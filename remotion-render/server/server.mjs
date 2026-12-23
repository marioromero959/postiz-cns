// Servicio interno de render para Postiz. Escucha solo dentro de la red de Docker (no se publica ningún puerto).
//   GET  /health                 -> { ok }
//   GET  /templates              -> plantillas y sus campos (para armar el formulario en Postiz)
//   POST /render                 -> { id }   body: { template, formato, props }
//   GET  /render/:id             -> { estado: 'en_cola'|'renderizando'|'listo'|'error', progreso, error? }
//   GET  /files/:id.mp4          -> el video terminado (se borra a las 3 horas)
// Todo menos /health y /files pide el header x-render-token (RENDER_TOKEN). Los archivos usan un id aleatorio.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';

const aqui = dirname(fileURLToPath(import.meta.url));
const SERVE_URL = process.env.BUNDLE_DIR || join(aqui, '..', 'build');
const SALIDA = process.env.OUTPUT_DIR || '/tmp/renders';
const TOKEN = process.env.RENDER_TOKEN || '';
const PUERTO = Number(process.env.PORT || 3000);
const CONCURRENCIA = Number(process.env.RENDER_CONCURRENCY || 2);
const MANIFIESTO = JSON.parse(readFileSync(join(aqui, '..', 'src', 'templates', 'manifest.json'), 'utf8'));
const TRES_HORAS = 3 * 60 * 60 * 1000;

if (!TOKEN) {
  console.error('Falta RENDER_TOKEN');
  process.exit(1);
}
mkdirSync(SALIDA, { recursive: true });

/** @type {Map<string, {estado: string, progreso: number, error?: string, creado: number}>} */
const trabajos = new Map();
const cola = [];
let ocupado = false;

const json = (res, status, cuerpo) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(cuerpo));
};

const leerCuerpo = (req) =>
  new Promise((resolve, reject) => {
    let datos = '';
    req.on('data', (c) => {
      datos += c;
      if (datos.length > 1_000_000) reject(new Error('Cuerpo demasiado grande'));
    });
    req.on('end', () => {
      try {
        resolve(datos ? JSON.parse(datos) : {});
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });

/** Completa los campos con sus valores por defecto y descarta los que la plantilla no conoce. */
const armarProps = (plantilla, formato, props) => {
  const salida = { formato: formato === 'horizontal' ? 'horizontal' : 'vertical' };
  // Marca del cliente (colores, logo, nombre), si viene
  const m = props?.marca;
  if (m && typeof m === 'object') {
    salida.marca = {};
    for (const k of ['colorFondo', 'colorTexto', 'colorAcento', 'logo', 'nombre', 'fuente']) {
      if (typeof m[k] === 'string' && m[k].length < 600) salida.marca[k] = m[k];
    }
  }
  for (const campo of plantilla.campos) {
    const v = props?.[campo.nombre];
    const vacio = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    salida[campo.nombre] = vacio ? (campo.defecto ?? (campo.tipo === 'imagenes' ? [] : '')) : v;
    if (campo.requerido && vacio) throw new Error(`Falta el campo "${campo.etiqueta}"`);
  }
  return salida;
};

// ── Locución con ElevenLabs (solo español, voces argentinas) ──
// Modelo más barato (flash: 0,5 crédito por carácter) y caché por texto+voz: el mismo texto no se vuelve a cobrar.
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY || process.env.ELEVENSLABS_API_KEY || '';
const VOCES = {
  // voces argentinas informales y expresivas (las de narrador grave suenan acartonadas en reels)
  Martina: 'oq8K6jJPiW08295EbH2y',
  Juan: 'CzkPDbeaChfMe9viILX7',
  Franco: 'kulszILr6ees0ArU8miO',
  Agustín: 'ByVRQtaK1WDOvTmP1PKO',
  Tomás: 'QK4xDwo9ESPHA4JNUpX3',
};
const lineasDe = (v, max) =>
  (Array.isArray(v) ? v.map(String) : String(v ?? '').split('\n')).map((l) => l.trim()).filter(Boolean).slice(0, max);

const textosDeVoz = (template, p) => {
  if (template === 'reel-texto') return [p.gancho, ...lineasDe(p.frases, 6), p.cierre];
  if (template === 'fotos-con-texto') {
    const n = Math.max(
      1,
      (Array.isArray(p.fotos) ? p.fotos : []).map((f) => (typeof f === 'string' ? f : f?.path)).filter((u) => /^https?:\/\//.test(u || '')).slice(0, 6).length
    );
    const textos = lineasDe(p.textos, 6);
    return [p.titulo, ...Array.from({ length: n }, (_, i) => textos[i] || ''), p.cierre];
  }
  return null;
};

const prepararVoz = async (template, inputProps) => {
  const eleccion = String(inputProps.voz || '').trim();
  if (!ELEVEN_KEY || /^sin voz$/i.test(eleccion)) return;
  const textos = textosDeVoz(template, inputProps);
  if (!textos) return;
  // una voz por video: la elegida o una argentina al azar
  const ids = Object.values(VOCES);
  const vel = Math.min(2, Math.max(0.8, Number(inputProps.velocidad) || 1.25));
  // ElevenLabs acelera de forma natural hasta 1,2x; lo que falta lo hace el reproductor
  const velVoz = Math.min(1.2, vel);
  const resto = vel / velVoz;
  const voz = VOCES[eleccion] || ids[Math.floor(Math.random() * ids.length)];
  try {
    const lineas = [];
    for (const texto of textos) {
      const limpio = String(texto || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 400);
      if (!limpio) {
        lineas.push(null);
        continue;
      }
      const nombre = 'voz-' + createHash('sha1').update(voz + '|v2|' + velVoz + '|' + limpio).digest('hex') + '.mp3';
      const ruta = join(SALIDA, nombre);
      if (!existsSync(ruta)) {
        const r = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + voz + '?output_format=mp3_44100_128', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'xi-api-key': ELEVEN_KEY },
          body: JSON.stringify({ text: limpio, model_id: 'eleven_turbo_v2_5', language_code: 'es', apply_text_normalization: 'on', voice_settings: { stability: 0.38, similarity_boost: 0.8, style: 0.4, use_speaker_boost: true, speed: velVoz } }),
          signal: AbortSignal.timeout(45000),
        });
        if (!r.ok) throw new Error('ElevenLabs ' + r.status);
        writeFileSync(ruta, Buffer.from(await r.arrayBuffer()));
      }
      // mp3 de 128 kbps: segundos = bytes * 8 / 128000
      lineas.push({ url: 'http://127.0.0.1:' + PUERTO + '/audio/' + nombre, seg: Math.round(((statSync(ruta).size * 8) / 128000 / resto) * 100) / 100, vel: resto });
    }
    if (lineas.some(Boolean)) inputProps.vozLineas = lineas;
  } catch (e) {
    // sin voz el video sale igual (con música)
    console.error('[voz] no se pudo generar la locución:', String(e?.message || e));
  }
};

// ── Carrusel: una imagen por página ──
const paginasDeCarrusel = (p) => {
  if (p.historia) {
    const f = (Array.isArray(p.fotos) ? p.fotos : []).map((x) => (typeof x === 'string' ? x : x?.path)).find((u) => /^https?:\/\//.test(u || ''));
    return [{ acento: p.acento, tema: 'oscuro', marca: p.marca, tipo: 'historia', n: 1, total: 1, titulo: p.titulo || '', texto: String(p.textoHistoria || ''), cierre: p.cierre || '', web: p.web || '', foto: f || '', estilo: p.estiloHistoria, familia: p.familiaHistoria, escala: p.escalaHistoria }];
  }
  const lista = lineasDe(p.paginas, 8).map((l) => {
    const [titulo, ...resto] = l.split('|');
    return { titulo: titulo.trim(), texto: resto.join('|').trim() };
  });
  const fotos = (Array.isArray(p.fotos) ? p.fotos : []).map((f) => (typeof f === 'string' ? f : f?.path)).filter((u) => /^https?:\/\//.test(u || ''));
  const total = lista.length + 2;
  const comunes = { acento: p.acento, tema: p.tema, marca: p.marca };
  return [
    { ...comunes, tipo: 'portada', n: 1, total, titulo: p.titulo || '', texto: p.subtitulo || '', foto: fotos[0] || '' },
    ...lista.map((x, i) => ({ ...comunes, tipo: 'contenido', n: i + 2, total, titulo: x.titulo, texto: x.texto, foto: fotos[i + 1] || '' })),
    { ...comunes, tipo: 'cierre', n: total, total, titulo: p.titulo || '', texto: '', cierre: p.cierre || '', web: p.web || '' },
  ];
};

const renderizarCarrusel = async (id, inputProps, t) => {
  const paginas = paginasDeCarrusel(inputProps);
  t.archivos = [];
  for (const [i, pagina] of paginas.entries()) {
    const composition = await selectComposition({ serveUrl: SERVE_URL, id: 'carrusel', inputProps: pagina });
    const nombre = id + '-' + (i + 1) + '.png';
    await renderStill({
      composition,
      serveUrl: SERVE_URL,
      output: join(SALIDA, nombre),
      inputProps: pagina,
      imageFormat: 'png',
      chromiumOptions: { gl: 'swiftshader' },
      timeoutInMilliseconds: 60000,
    });
    t.archivos.push(nombre);
    t.progreso = Math.round(((i + 1) / paginas.length) * 100);
  }
};

const procesarCola = async () => {
  if (ocupado) return;
  const siguiente = cola.shift();
  if (!siguiente) return;
  ocupado = true;
  const { id, template, inputProps } = siguiente;
  const t = trabajos.get(id);
  t.estado = 'renderizando';
  const inicio = Date.now();
  try {
    if (template === 'carrusel') {
      await renderizarCarrusel(id, inputProps, t);
      t.estado = 'listo';
      t.progreso = 100;
      console.log('[render] ' + id + ' carrusel listo con ' + t.archivos.length + ' páginas en ' + Math.round((Date.now() - inicio) / 1000) + ' s');
      return;
    }
    await prepararVoz(template, inputProps);
    const composition = await selectComposition({ serveUrl: SERVE_URL, id: template, inputProps });
    await renderMedia({
      composition,
      serveUrl: SERVE_URL,
      codec: 'h264',
      inputProps,
      outputLocation: join(SALIDA, `${id}.mp4`),
      concurrency: CONCURRENCIA,
      jpegQuality: 85,
      chromiumOptions: { gl: 'swiftshader' },
      // videos grabados: caché de fotogramas acotada (con 2,5 GB de RAM se queda sin memoria) y más margen por fotograma
      offthreadVideoCacheSizeInBytes: 256 * 1024 * 1024,
      offthreadVideoThreads: 1,
      timeoutInMilliseconds: 120000,
      onProgress: ({ progress }) => {
        t.progreso = Math.round(progress * 100);
      },
    });
    t.estado = 'listo';
    t.progreso = 100;
    console.log(`[render] ${id} ${template} listo en ${Math.round((Date.now() - inicio) / 1000)} s`);
  } catch (err) {
    t.estado = 'error';
    t.error = String(err?.message || err).slice(0, 500);
    console.error(`[render] ${id} error:`, err);
  } finally {
    ocupado = false;
    void procesarCola();
  }
};

// Limpieza de videos y trabajos viejos
setInterval(() => {
  const ahora = Date.now();
  for (const f of readdirSync(SALIDA)) {
    const ruta = join(SALIDA, f);
    try {
      if (ahora - statSync(ruta).mtimeMs > TRES_HORAS) unlinkSync(ruta);
    } catch {}
  }
  for (const [id, t] of trabajos) if (ahora - t.creado > TRES_HORAS) trabajos.delete(id);
}, 10 * 60 * 1000).unref();

const servidor = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const ruta = url.pathname;

    if (req.method === 'GET' && ruta === '/health') return json(res, 200, { ok: true });

    const audioVoz = /^\/audio\/(voz-[0-9a-f]{40}\.mp3)$/.exec(ruta);
    if (req.method === 'GET' && audioVoz) {
      const p = join(SALIDA, audioVoz[1]);
      if (!existsSync(p)) return json(res, 404, { error: 'No existe' });
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': statSync(p).size });
      return createReadStream(p).pipe(res);
    }

    const imagenPagina = /^\/files\/([0-9a-f-]{36}-\d{1,2}\.png)$/.exec(ruta);
    if (req.method === 'GET' && imagenPagina) {
      const p = join(SALIDA, imagenPagina[1]);
      if (!existsSync(p)) return json(res, 404, { error: 'No existe' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': statSync(p).size });
      return createReadStream(p).pipe(res);
    }

    const archivo = /^\/files\/([0-9a-f-]{36})\.mp4$/.exec(ruta);
    if (req.method === 'GET' && archivo) {
      const p = join(SALIDA, `${archivo[1]}.mp4`);
      if (!existsSync(p)) return json(res, 404, { error: 'No existe' });
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': statSync(p).size });
      return createReadStream(p).pipe(res);
    }

    // Música de fondo para la vista previa del editor (con Range, para poder adelantar)
    const pistaMusica = /^\/player\/static\/musica\/([a-z0-9-]+\.mp3)$/.exec(ruta);
    if (req.method === 'GET' && pistaMusica) {
      const p = join(aqui, '..', 'public', 'musica', pistaMusica[1]);
      if (!existsSync(p)) return json(res, 404, { error: 'No existe' });
      const total = statSync(p).size;
      const rango = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (rango && (rango[1] || rango[2])) {
        const inicio = rango[1] ? Number(rango[1]) : Math.max(0, total - Number(rango[2]));
        const fin = rango[1] && rango[2] ? Math.min(Number(rango[2]), total - 1) : total - 1;
        if (inicio > fin || inicio >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          return res.end();
        }
        res.writeHead(206, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': fin - inicio + 1,
          'Content-Range': `bytes ${inicio}-${fin}/${total}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=3600',
        });
        return createReadStream(p, { start: inicio, end: fin }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': total, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600' });
      return createReadStream(p).pipe(res);
    }

    // Reproductor del editor de video (Postiz lo pide con la sesión del usuario y lo reenvía)
    const reproductor = /^\/player\/(index\.html|player\.js|static\/(bebas\.woff2|manrope\.woff2|cnslogo\.png))$/.exec(ruta);
    if (req.method === 'GET' && reproductor) {
      const p = reproductor[2] ? join(aqui, '..', 'public', reproductor[2]) : join(aqui, '..', 'player-dist', reproductor[1]);
      if (!existsSync(p)) return json(res, 404, { error: 'No existe' });
      const tipo = { html: 'text/html; charset=utf-8', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png' }[
        p.split('.').pop()
      ];
      res.writeHead(200, { 'Content-Type': tipo, 'Content-Length': statSync(p).size, 'Cache-Control': 'public, max-age=300' });
      return createReadStream(p).pipe(res);
    }

    if (req.headers['x-render-token'] !== TOKEN) return json(res, 401, { error: 'No autorizado' });

    if (req.method === 'GET' && ruta === '/templates') return json(res, 200, { templates: MANIFIESTO.filter((m) => m.salida !== 'imagenes') });

    if (req.method === 'POST' && ruta === '/render') {
      const body = await leerCuerpo(req);
      // "edicion": la edición de un video grabado (la arma Postiz desde el editor); no aparece en el manifiesto
      const plantilla =
        body.template === 'edicion' ? { id: 'edicion' } : MANIFIESTO.find((m) => m.id === body.template);
      if (!plantilla) return json(res, 400, { error: `No existe la plantilla "${body.template}"` });
      let inputProps;
      try {
        inputProps = plantilla.id === 'edicion' ? body.props || {} : armarProps(plantilla, body.formato, body.props || {});
      } catch (e) {
        return json(res, 400, { error: e.message });
      }
      // historia de una sola imagen (9:16) en vez de un carrusel
      if (plantilla.id === 'carrusel' && body.props?.historia) {
        inputProps.historia = true;
        inputProps.textoHistoria = String(body.props.textoHistoria || '').slice(0, 400);
        inputProps.estiloHistoria = ['clasica', 'centrada', 'tarjeta', 'banda', 'minimal', 'cartel'].includes(body.props.estiloHistoria) ? body.props.estiloHistoria : 'clasica';
        inputProps.familiaHistoria = ['marca', 'bebas', 'manrope'].includes(body.props.familiaHistoria) ? body.props.familiaHistoria : 'marca';
        inputProps.escalaHistoria = Math.min(1.4, Math.max(0.7, Number(body.props.escalaHistoria) || 1));
        // con Bebas o Manrope a propósito no se usa la tipografía del kit de marca
        if (inputProps.familiaHistoria !== 'marca' && inputProps.marca) inputProps.marca.fuente = undefined;
      }
      // velocidad de la voz (1 = normal)
      inputProps.velocidad = Math.min(2, Math.max(0.8, Number(body.props?.velocidad) || 1.25));
      // videos de fondo por escena (los pasa Postiz; solo enlaces http/https, hasta 8)
      if (Array.isArray(body.props?.fondos) && plantilla.id === 'reel-texto') {
        inputProps.fondos = body.props.fondos
          .map((f) => ({ url: String(f?.url || '') }))
          .filter((f) => /^https?:[/][/]/.test(f.url) && f.url.length < 600)
          .slice(0, 8);
      }
      // la tipografía de la marca se baja acá y se pasa incrustada: el navegador del render no puede cargarla de otro origen (CORS)
      try {
        const m = inputProps.marca;
        if (m && /^https?:[/][/]/.test(m.fuente || '')) {
          const r = await fetch(m.fuente, { signal: AbortSignal.timeout(20000) });
          const buf = Buffer.from(await r.arrayBuffer());
          if (r.ok && buf.length > 1000 && buf.length < 3000000) m.fuente = 'data:font/ttf;base64,' + buf.toString('base64');
          else m.fuente = undefined;
        }
      } catch (e) {
        console.log('[render] no se pudo bajar la tipografía de la marca: ' + e.message);
        if (inputProps.marca) inputProps.marca.fuente = undefined;
      }
      if (cola.length >= 10) return json(res, 429, { error: 'Hay muchos videos en cola, probá en unos minutos' });
      const id = randomUUID();
      trabajos.set(id, { estado: 'en_cola', progreso: 0, creado: Date.now() });
      cola.push({ id, template: plantilla.id, inputProps });
      void procesarCola();
      return json(res, 202, { id });
    }

    const estado = /^\/render\/([0-9a-f-]{36})$/.exec(ruta);
    if (req.method === 'GET' && estado) {
      const t = trabajos.get(estado[1]);
      if (!t) return json(res, 404, { error: 'No existe' });
      return json(res, 200, { estado: t.estado, progreso: t.progreso, error: t.error, archivos: t.archivos });
    }

    return json(res, 404, { error: 'No existe' });
  } catch (err) {
    return json(res, 500, { error: String(err?.message || err) });
  }
});

servidor.listen(PUERTO, () => console.log(`remotion-render escuchando en :${PUERTO} (bundle ${SERVE_URL})`));
