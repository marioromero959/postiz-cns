'use client';

// CNS: editor por capas de historias y carruseles. Lienzo propio (sin librerías): mover, cambiar tamaño, editar y borrar
// textos, imágenes y formas, con la tipografía de la marca. Lo que se ve es lo que se exporta (mismo dibujo).
import React, { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';

export interface Capa {
  id: string;
  tipo: 'texto' | 'imagen' | 'forma' | 'degradado';
  nombre: string;
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  bloqueada?: boolean;
  opacidad?: number;
  // texto
  texto?: string;
  tam?: number;
  peso?: number;
  /** tipografía: la de la marca (por defecto), Bebas o Manrope */
  familia?: 'bebas' | 'manrope';
  color?: string;
  alinear?: 'left' | 'center' | 'right';
  interlineado?: number;
  mayus?: boolean;
  espaciado?: number;
  sombra?: boolean;
  fondo?: string; // "píldora" detrás del texto
  radio?: number;
  // imagen
  src?: string;
  ajuste?: 'cover' | 'contain';
  desenfoque?: number;
  brillo?: number;
  // forma
  relleno?: string;
  // degradado vertical
  desde?: string;
  hasta?: string;
}
export interface Pagina {
  ancho: number;
  alto: number;
  fondo: string;
  capas: Capa[];
}
interface Marca {
  nombre: string;
  colorFondo?: string | null;
  colorTexto?: string | null;
  colorAcento?: string | null;
  logoPath?: string | null;
  fuentePath?: string | null;
  web?: string | null;
}

const FAMILIA = 'MarcaFuente';
const uid = () => Math.random().toString(36).slice(2, 10);
const publica = (u?: string | null) => (u ? u.replace(/^https?:\/\/postiz:5000/, typeof window !== 'undefined' ? window.location.origin : '') : '');
const HEX = /^#[0-9a-fA-F]{6}$/;

// ── dibujo ──────────────────────────────────────────────────────────────────
const NOMBRE_FAMILIA: Record<string, string> = { bebas: 'Bebas Neue', manrope: 'Manrope' };
const fuenteCss = (c: Capa) => `${c.peso || 400} ${c.tam || 48}px "${(c.familia && NOMBRE_FAMILIA[c.familia]) || FAMILIA}", Impact, sans-serif`;

const partirLineas = (ctx: CanvasRenderingContext2D, c: Capa, maxW: number) => {
  ctx.font = fuenteCss(c);
  (ctx as any).letterSpacing = `${c.espaciado || 0}px`;
  const base = c.mayus ? (c.texto || '').toUpperCase() : c.texto || '';
  const salida: string[] = [];
  for (const par of base.split('\n')) {
    let linea = '';
    for (const pal of par.split(' ')) {
      const t = linea ? `${linea} ${pal}` : pal;
      if (linea && ctx.measureText(t).width > maxW) {
        salida.push(linea);
        linea = pal;
      } else linea = t;
    }
    salida.push(linea);
  }
  return salida;
};

const PAD_X = 40;
const PAD_Y = 16;

/** Caja que ocupa una capa (los textos se miden con su tipografía). */
const caja = (ctx: CanvasRenderingContext2D, c: Capa) => {
  if (c.tipo !== 'texto') return { x: c.x, y: c.y, w: c.w, h: c.h };
  const inter = (c.tam || 48) * (c.interlineado || 1.15);
  if (c.fondo) {
    const lineas = partirLineas(ctx, c, c.w - PAD_X * 2);
    const ancho = Math.max(...lineas.map((l) => ctx.measureText(l).width), 10);
    return { x: c.x, y: c.y, w: ancho + PAD_X * 2, h: lineas.length * inter + PAD_Y * 2 };
  }
  const lineas = partirLineas(ctx, c, c.w);
  return { x: c.x, y: c.y, w: c.w, h: lineas.length * inter };
};

const rectRedondeado = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
};

const dibujarCapa = (ctx: CanvasRenderingContext2D, c: Capa, imgs: Map<string, HTMLImageElement>) => {
  ctx.save();
  ctx.globalAlpha = c.opacidad ?? 1;
  if (c.tipo === 'degradado') {
    const g = ctx.createLinearGradient(0, c.y, 0, c.y + c.h);
    g.addColorStop(0, c.desde || 'rgba(8,12,24,0)');
    g.addColorStop(1, c.hasta || 'rgba(8,12,24,.9)');
    ctx.fillStyle = g;
    ctx.fillRect(c.x, c.y, c.w, c.h);
  } else if (c.tipo === 'forma') {
    ctx.fillStyle = c.relleno || '#0E82EC';
    rectRedondeado(ctx, c.x, c.y, c.w, c.h, c.radio || 0);
    ctx.fill();
  } else if (c.tipo === 'imagen') {
    const img = c.src ? imgs.get(c.src) : undefined;
    if (img && img.complete && img.naturalWidth) {
      ctx.beginPath();
      ctx.rect(c.x, c.y, c.w, c.h);
      ctx.clip();
      const filtros = [c.desenfoque ? `blur(${c.desenfoque}px)` : '', c.brillo && c.brillo !== 1 ? `brightness(${c.brillo})` : ''].filter(Boolean).join(' ');
      if (filtros) (ctx as any).filter = filtros;
      const k = (c.ajuste === 'contain' ? Math.min : Math.max)(c.w / img.naturalWidth, c.h / img.naturalHeight);
      const w = img.naturalWidth * k;
      const h = img.naturalHeight * k;
      ctx.drawImage(img, c.x + (c.w - w) / 2, c.y + (c.h - h) / 2, w, h);
    } else {
      ctx.fillStyle = 'rgba(128,128,128,.25)';
      ctx.fillRect(c.x, c.y, c.w, c.h);
    }
  } else {
    const inter = (c.tam || 48) * (c.interlineado || 1.15);
    const b = caja(ctx, c);
    const lineas = partirLineas(ctx, c, c.fondo ? c.w - PAD_X * 2 : c.w);
    if (c.fondo) {
      ctx.fillStyle = c.fondo;
      rectRedondeado(ctx, b.x, b.y, b.w, b.h, c.radio ?? 100);
      ctx.fill();
    }
    if (c.sombra) {
      ctx.shadowColor = 'rgba(0,0,0,.45)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
    }
    ctx.fillStyle = c.color || '#ffffff';
    ctx.textBaseline = 'middle';
    const alinear = c.fondo ? 'left' : c.alinear || 'left';
    ctx.textAlign = alinear;
    const x0 = c.fondo ? c.x + PAD_X : alinear === 'center' ? c.x + c.w / 2 : alinear === 'right' ? c.x + c.w : c.x;
    const y0 = c.y + (c.fondo ? PAD_Y : 0);
    lineas.forEach((l, i) => ctx.fillText(l, x0, y0 + (i + 0.5) * inter));
  }
  ctx.restore();
};

const dibujarPagina = (ctx: CanvasRenderingContext2D, pg: Pagina, imgs: Map<string, HTMLImageElement>) => {
  ctx.clearRect(0, 0, pg.ancho, pg.alto);
  ctx.fillStyle = pg.fondo;
  ctx.fillRect(0, 0, pg.ancho, pg.alto);
  for (const c of pg.capas) if (c.visible) dibujarCapa(ctx, c, imgs);
};

// ── diseños iniciales (parecidos a los que genera Remotion) ──────────────────
const medidor = () => document.createElement('canvas').getContext('2d')!;

const apilar = (items: Capa[], base: number, hueco: number[], finY: number) => {
  const ctx = medidor();
  const alturas = items.map((c) => caja(ctx, c).h);
  const total = alturas.reduce((a, b) => a + b, 0) + hueco.reduce((a, b) => a + b, 0);
  let y = finY - total;
  items.forEach((c, i) => {
    c.y = y;
    y += alturas[i] + (hueco[i] || 0);
  });
  return items;
};


// ── plantillas de historia (1080×1920) ───────────────────────────────────────
export const ESTILOS_HISTORIA: [string, string][] = [
  ['clasica', 'Clásica'],
  ['centrada', 'Centrada'],
  ['tarjeta', 'Tarjeta'],
  ['banda', 'Banda de color'],
  ['minimal', 'Minimal'],
  ['cartel', 'Cartel'],
];
interface DatosHistoria {
  titulo: string;
  lineas: string[];
  cierre: string;
  nombre: string;
  acento: string;
  fondo: string;
  texto: string;
  foto?: string;
  logo?: string;
  /** tipografía (marca, bebas, manrope) y escala del texto */
  familia?: string;
  escala?: number;
}
const plantillaHistoria = (estilo: string, d: DatosHistoria): Pagina => {
  const capas: Capa[] = [];
  const esc = Math.min(1.4, Math.max(0.7, Number(d.escala) || 1));
  const fam: 'bebas' | 'manrope' | undefined = d.familia === 'bebas' || d.familia === 'manrope' ? d.familia : undefined;
  const T = (parcial: Partial<Capa>): Capa => {
    const c: Capa = { id: uid(), tipo: 'texto', nombre: 'Texto', x: 80, y: 0, w: 920, h: 0, visible: true, tam: 54, peso: 600, color: '#ffffff', ...parcial };
    // tamaño elegido y tipografía: Manrope es más ancha que Bebas, así que el título se achica un poco
    c.tam = Math.round((c.tam || 54) * esc * (fam === 'manrope' ? (c.nombre === 'Título' ? 0.7 : 0.92) : 1));
    if (fam) {
      c.familia = fam;
      if (fam === 'bebas' && c.nombre === 'Título') c.peso = 400;
    }
    return c;
  };
  const fotoCapas = (brillo: number, y = 0, alto = 1920) => {
    if (!d.foto) return;
    capas.push({ id: uid(), tipo: 'imagen', nombre: 'Fondo (desenfocado)', x: -120, y: y - 200, w: 1320, h: alto + 400, visible: true, bloqueada: true, src: d.foto, ajuste: 'cover', desenfoque: 40, brillo: 0.55 });
    capas.push({ id: uid(), tipo: 'imagen', nombre: 'Foto', x: 0, y, w: 1080, h: alto, visible: true, bloqueada: true, src: d.foto, ajuste: 'contain', brillo });
  };
  const barra = (): Capa => ({ id: uid(), tipo: 'forma', nombre: 'Barra', x: 80, y: 0, w: 190, h: 14, visible: true, relleno: d.acento, radio: 8 });
  const marcaTxt = (parcial: Partial<Capa> = {}) => (d.nombre ? [T({ nombre: 'Marca', texto: d.nombre, y: 210, tam: 32, peso: 800, color: d.acento, espaciado: 4, ...parcial })] : []);
  const lineasTxt = (parcial: Partial<Capa> = {}) => d.lineas.map((l, i) => T({ nombre: `Línea ${i + 1}`, texto: l, ...parcial }));
  const boton = (parcial: Partial<Capa> = {}) => (d.cierre ? [T({ nombre: 'Botón', texto: d.cierre, tam: 42, peso: 800, fondo: d.acento, radio: 100, ...parcial })] : []);
  const centrarCaja = (c: Capa) => {
    const b = caja(medidor(), c);
    c.x = Math.round((1080 - b.w) / 2);
    return c;
  };
  let fondo = d.fondo;

  if (estilo === 'clasica') {
    fotoCapas(1);
    capas.push({ id: uid(), tipo: 'degradado', nombre: 'Sombra', x: 0, y: 0, w: 1080, h: 1920, visible: true, bloqueada: true, desde: 'rgba(8,12,24,.45)', hasta: 'rgba(8,12,24,.92)' });
    capas.push(...marcaTxt());
    const pila = [T({ nombre: 'Título', texto: d.titulo, tam: 130, peso: 800, interlineado: 0.98, sombra: true }), barra(), ...lineasTxt({ sombra: true }), ...boton()];
    apilar(pila, 0, [30, 30, ...d.lineas.map(() => 14), 0], 1590);
    capas.push(...pila);
  } else if (estilo === 'centrada') {
    fotoCapas(1);
    capas.push({ id: uid(), tipo: 'forma', nombre: 'Velo', x: 0, y: 0, w: 1080, h: 1920, visible: true, bloqueada: true, relleno: 'rgba(8,12,24,.55)' });
    capas.push(...marcaTxt({ alinear: 'center', y: 160 }));
    const pila = [
      T({ nombre: 'Título', texto: d.titulo, tam: 150, peso: 800, interlineado: 0.98, alinear: 'center', sombra: true }),
      ...lineasTxt({ alinear: 'center', sombra: true }),
      ...boton().map(centrarCaja),
    ];
    apilar(pila, 0, [36, ...d.lineas.map(() => 14), 0], 1130);
    capas.push(...pila);
    const cta = pila.find((c) => c.nombre === 'Botón');
    if (cta) centrarCaja(cta);
  } else if (estilo === 'tarjeta') {
    fotoCapas(1, 0, 1400);
    capas.push({ id: uid(), tipo: 'forma', nombre: 'Tarjeta', x: 60, y: 1050, w: 960, h: 700, visible: true, relleno: '#ffffff', radio: 48 });
    const pila = [
      T({ nombre: 'Título', texto: d.titulo, x: 110, w: 860, tam: 100, peso: 800, color: '#111827', interlineado: 1 }),
      ...lineasTxt({ x: 110, w: 860, tam: 46, color: '#374151' }),
      ...boton({ x: 110, w: 860 }),
    ];
    apilar(pila, 0, [26, ...d.lineas.map(() => 10), 0], 1700);
    capas.push(...pila);
    capas.push(...marcaTxt({ y: 140 }));
  } else if (estilo === 'banda') {
    fondo = d.fondo;
    fotoCapas(1, 0, 1100);
    capas.push({ id: uid(), tipo: 'forma', nombre: 'Banda', x: 0, y: 1020, w: 1080, h: 900, visible: true, relleno: d.acento });
    const pila = [T({ nombre: 'Título', texto: d.titulo, tam: 120, peso: 800, color: '#ffffff', interlineado: 1 }), ...lineasTxt({ tam: 48 }), ...boton({ fondo: '#ffffff', color: d.acento })];
    apilar(pila, 0, [26, ...d.lineas.map(() => 10), 0], 1790);
    capas.push(...pila);
    capas.push(...marcaTxt({ y: 130 }));
  } else if (estilo === 'minimal') {
    fondo = d.fondo;
    capas.push(...marcaTxt({ y: 160, color: d.acento }));
    const pila = [barra(), T({ nombre: 'Título', texto: d.titulo, tam: 160, peso: 800, color: d.texto === '#ffffff' && /^#f/i.test(d.fondo) ? '#111827' : d.texto, interlineado: 0.98 }), ...lineasTxt({ tam: 54, color: '#9ca3af' }), ...boton()];
    apilar(pila, 0, [50, 40, ...d.lineas.map(() => 14), 0], 1500);
    capas.push(...pila);
  } else {
    // cartel: la foto con un título enorme arriba y el botón abajo
    fotoCapas(0.85);
    capas.push({ id: uid(), tipo: 'degradado', nombre: 'Sombra', x: 0, y: 0, w: 1080, h: 1920, visible: true, bloqueada: true, desde: 'rgba(8,12,24,.8)', hasta: 'rgba(8,12,24,.6)' });
    capas.push(T({ nombre: 'Título', texto: d.titulo, y: 220, tam: 190, peso: 800, interlineado: 0.92, mayus: true, color: '#ffffff', sombra: true }));
    const abajo = [...lineasTxt({ tam: 52, sombra: true }), ...boton()];
    apilar(abajo, 0, [...d.lineas.map(() => 14), 0], 1700);
    capas.push(...abajo);
    capas.push(...marcaTxt({ y: 120 }));
  }
  if (d.logo) capas.push({ id: uid(), tipo: 'imagen', nombre: 'Logo', x: 80, y: 80, w: 150, h: 150, visible: false, src: d.logo, ajuste: 'contain' });
  return { ancho: 1080, alto: 1920, fondo, capas };
};

const construirInicial = (pieza: any, marca: Marca | undefined, datos: any): Pagina[] => {
  const acento = marca?.colorAcento && HEX.test(marca.colorAcento) ? marca.colorAcento : '#0E82EC';
  const nombre = (marca?.nombre || '').toUpperCase();
  const lineas = String(pieza.guion || '').split('\n').map((l: string) => l.trim()).filter(Boolean);
  const tieneCierre = !!datos?.cierre && lineas.length > 1;
  const cierre = tieneCierre ? lineas[lineas.length - 1] : datos?.cierre || '';
  const medio = tieneCierre ? lineas.slice(1, -1) : lineas.slice(1);
  const t = (partial: Partial<Capa>): Capa => ({ id: uid(), tipo: 'texto', nombre: 'Texto', x: 80, y: 0, w: 920, h: 0, visible: true, tam: 54, peso: 600, color: '#ffffff', ...partial });

  const foto = publica(datos?.fotoFondo);
  if (pieza.formato === 'remotion-historia') {
    return [
      plantillaHistoria(ESTILOS_HISTORIA.some(([id]) => id === datos?.estiloHistoria) ? datos.estiloHistoria : 'clasica', {
        titulo: lineas[0] || '',
        lineas: medio.slice(0, 2),
        cierre,
        nombre,
        acento,
        fondo: marca?.colorFondo && HEX.test(marca.colorFondo) ? marca.colorFondo : '#0b1020',
        texto: '#ffffff',
        foto,
        logo: marca?.logoPath ? publica(marca.logoPath) : '',
        familia: datos?.fuenteHistoria,
        escala: datos?.tamHistoria,
      }),
    ];
  }

  // carrusel: portada, una página por idea y cierre
  const fondo = marca?.colorFondo && HEX.test(marca.colorFondo) ? marca.colorFondo : '#0f172a';
  const texto = marca?.colorTexto && HEX.test(marca.colorTexto) ? marca.colorTexto : '#f7f9fc';
  const fotos: string[] = (datos?.fotosFondo || []).map(publica);
  const ideas = medio.map((l: string) => {
    const i = l.indexOf(':');
    return i > 0 ? { titulo: l.slice(0, i).trim(), texto: l.slice(i + 1).trim() } : { titulo: l, texto: '' };
  });
  const total = ideas.length + 2;
  const paginas: Pagina[] = [];
  const base = (n: number, foto?: string): Capa[] => [
    ...(foto ? ([{ id: uid(), tipo: 'imagen', nombre: 'Fondo', x: 0, y: 0, w: 1080, h: 1080, visible: true, bloqueada: true, src: foto, ajuste: 'cover', brillo: 0.5 }] as Capa[]) : []),
    t({ nombre: 'Marca', texto: nombre, y: 70, tam: 30, peso: 800, color: acento, espaciado: 4 }),
    t({ nombre: 'Número', texto: `${String(n).padStart(2, '0')}/${String(total).padStart(2, '0')}`, x: 700, y: 70, w: 300, tam: 30, peso: 700, color: texto, alinear: 'right' }),
  ];
  const pt = foto0(fotos, 0);
  paginas.push({
    ancho: 1080,
    alto: 1080,
    fondo,
    capas: [...base(1, pt), apilar([t({ nombre: 'Título', texto: lineas[0] || '', tam: 120, peso: 800, color: texto, interlineado: 1 })], 0, [], 900)[0]],
  });
  ideas.forEach((idea: { titulo: string; texto: string }, i: number) => {
    const pila = apilar(
      [t({ nombre: 'Título', texto: idea.titulo, tam: 100, peso: 800, color: texto, interlineado: 1 }), t({ nombre: 'Texto', texto: idea.texto, tam: 48, peso: 500, color: texto })],
      0,
      [24, 0],
      900
    );
    paginas.push({
      ancho: 1080,
      alto: 1080,
      fondo,
      capas: [...base(i + 2, foto0(fotos, i + 1)), t({ nombre: 'Número grande', texto: String(i + 1).padStart(2, '0'), y: 160, tam: 220, peso: 800, color: acento, w: 500 }), ...pila],
    });
  });
  const botonCierre = t({ nombre: 'Botón', texto: cierre || 'Escribinos', tam: 46, peso: 800, color: '#fff', fondo: acento, radio: 100, w: 920 });
  paginas.push({
    ancho: 1080,
    alto: 1080,
    fondo,
    capas: [...base(total), ...apilar([t({ nombre: 'Título', texto: lineas[0] || '', tam: 100, peso: 800, color: texto, interlineado: 1 }), botonCierre], 0, [40, 0], 900)],
  });
  return paginas;
};
const foto0 = (fotos: string[], i: number) => (fotos.length ? fotos[i % fotos.length] : undefined);

// ── editor ──────────────────────────────────────────────────────────────────
const boton =
  'h-[38px] px-[14px] rounded-[8px] text-[14px] flex items-center justify-center gap-[6px] border border-newTableBorder hover:border-[#0E82EC] hover:text-[#0E82EC] transition-colors disabled:opacity-50';
const botonP =
  'h-[36px] px-[16px] rounded-[8px] text-[13px] font-[600] text-white bg-[#0E82EC] hover:bg-[#0A67BD] flex items-center justify-center gap-[8px] transition-colors disabled:opacity-60';
const campo = 'w-full bg-newBgColorInner border border-newTableBorder rounded-[8px] text-newTextColor px-[12px] py-[9px] outline-none focus:border-[#0E82EC] text-[15px]';

export const EditorCapas: FC<{
  pieza: { id: string; customerId: string; titulo: string; formato: string; guion: string; datos?: string | null };
  onCerrar: () => void;
  onGuardado: () => void;
}> = ({ pieza, onCerrar, onGuardado }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const { data: clientes } = useSWR<any[]>('cns-clientes', async () => (await fetch('/cns/clientes')).json());
  const datos = useMemo(() => {
    try {
      return JSON.parse(pieza.datos || '{}');
    } catch {
      return {};
    }
  }, [pieza.datos]);
  const cliente = (Array.isArray(clientes) ? clientes : []).find((c) => c.id === pieza.customerId);
  const marca: Marca | undefined = cliente ? { ...(cliente.marca || {}), nombre: cliente.nombre } : undefined;

  const [paginas, setPaginas] = useState<Pagina[] | null>(null);
  const [pag, setPag] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [fuenteLista, setFuenteLista] = useState(false);
  const [version, setVersion] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [selector, setSelector] = useState<null | 'agregar' | 'reemplazar'>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgs = useRef<Map<string, HTMLImageElement>>(new Map());
  const arrastre = useRef<null | { modo: 'mover' | 'tam'; sx: number; sy: number; c: Capa }>(null);
  const paginasRef = useRef<Pagina[] | null>(null);
  const pasado = useRef<Pagina[][]>([]);
  const futuro = useRef<Pagina[][]>([]);
  const ultimaClave = useRef<{ k: string; t: number }>({ k: '', t: 0 });
  const [, repintar] = useState(0);
  paginasRef.current = paginas;
  const guardarHistoria = (clave?: string) => {
    const ahora = Date.now();
    // los cambios seguidos del mismo campo (escribir, deslizar) cuentan como uno solo
    if (clave && ultimaClave.current.k === clave && ahora - ultimaClave.current.t < 900) {
      ultimaClave.current.t = ahora;
      return;
    }
    ultimaClave.current = { k: clave || '', t: ahora };
    if (paginasRef.current) pasado.current = [...pasado.current.slice(-60), paginasRef.current];
    futuro.current = [];
    repintar((n) => n + 1);
  };
  const mutar = (fn: (ps: Pagina[]) => Pagina[], clave?: string) => {
    const ps = paginasRef.current;
    if (!ps) return;
    guardarHistoria(clave);
    setPaginas(fn(ps));
  };
  const deshacer = () => {
    const a = pasado.current.pop();
    if (!a || !paginasRef.current) return;
    futuro.current.push(paginasRef.current);
    ultimaClave.current = { k: '', t: 0 };
    setPaginas(a);
    repintar((n) => n + 1);
  };
  const rehacer = () => {
    const a = futuro.current.pop();
    if (!a || !paginasRef.current) return;
    pasado.current.push(paginasRef.current);
    ultimaClave.current = { k: '', t: 0 };
    setPaginas(a);
    repintar((n) => n + 1);
  };
  const areaTexto = useRef<HTMLTextAreaElement>(null);

  // tipografía de la marca (mismo origen que Postiz: sin problemas de CORS)
  useEffect(() => {
    // Bebas y Manrope (las de los videos e historias de CNS)
    [['Bebas Neue', 'bebas'], ['Manrope', 'manrope']].forEach(([nombre, archivo]) => {
      new FontFace(nombre, `url(/cns-fuentes/${archivo}.woff2)`, { weight: '100 900' })
        .load()
        .then((f) => {
          (document.fonts as any).add(f);
          setVersion((v) => v + 1);
        })
        .catch(() => null);
    });
  }, []);
  useEffect(() => {
    if (!clientes) return;
    const url = marca?.fuentePath;
    if (!url) {
      setFuenteLista(true);
      return;
    }
    new FontFace(FAMILIA, `url(${url})`, { weight: '100 900' })
      .load()
      .then((f) => {
        (document.fonts as any).add(f);
      })
      .catch(() => null)
      .finally(() => setFuenteLista(true));
  }, [clientes]);

  const cargarImagen = useCallback((src?: string) => {
    if (!src || imgs.current.has(src)) return;
    const im = new Image();
    im.onload = () => setVersion((v) => v + 1);
    im.src = src;
    imgs.current.set(src, im);
  }, []);

  // diseño inicial (o las capas guardadas la última vez)
  useEffect(() => {
    if (!fuenteLista || paginas) return;
    const guardado = datos?.capas?.paginas;
    setPaginas(Array.isArray(guardado) && guardado.length ? guardado : construirInicial(pieza, marca, datos));
  }, [fuenteLista]);
  useEffect(() => {
    paginas?.forEach((p) => p.capas.forEach((c) => c.src && cargarImagen(c.src)));
  }, [paginas]);

  const pagina = paginas?.[pag];
  const capaSel = pagina?.capas.find((c) => c.id === sel) || null;

  // dibujo en pantalla
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !pagina) return;
    cv.width = pagina.ancho;
    cv.height = pagina.alto;
    const ctx = cv.getContext('2d')!;
    dibujarPagina(ctx, pagina, imgs.current);
    if (capaSel && capaSel.visible) {
      const b = caja(ctx, capaSel);
      ctx.save();
      ctx.strokeStyle = '#0E82EC';
      ctx.lineWidth = 5;
      ctx.setLineDash([18, 10]);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#0E82EC';
      ctx.fillRect(b.x + b.w - 18, b.y + b.h - 18, 36, 36);
      ctx.restore();
    }
  }, [paginas, pag, sel, version, fuenteLista]);

  const cambiarCapa = (id: string, parcial: Partial<Capa>) =>
    mutar((ps) => ps.map((p, i) => (i !== pag ? p : { ...p, capas: p.capas.map((c) => (c.id === id ? { ...c, ...parcial } : c)) })), `${id}:${Object.keys(parcial).join(',')}`);
  // durante un arrastre se mueve sin llenar el historial (se guardó una vez al empezar)
  const moverSinHistoria = (id: string, parcial: Partial<Capa>) =>
    setPaginas((ps) => ps && ps.map((p, i) => (i !== pag ? p : { ...p, capas: p.capas.map((c) => (c.id === id ? { ...c, ...parcial } : c)) })));
  const cambiarPagina = (parcial: Partial<Pagina>) => mutar((ps) => ps.map((p, i) => (i === pag ? { ...p, ...parcial } : p)), 'pagina');

  const punto = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * pagina!.ancho, y: ((e.clientY - r.top) / r.height) * pagina!.alto };
  };

  const alBajar = (e: React.PointerEvent) => {
    if (!pagina) return;
    const p = punto(e);
    const ctx = canvasRef.current!.getContext('2d')!;
    if (capaSel && capaSel.visible) {
      const b = caja(ctx, capaSel);
      if (p.x >= b.x + b.w - 40 && p.x <= b.x + b.w + 22 && p.y >= b.y + b.h - 40 && p.y <= b.y + b.h + 22) {
        guardarHistoria();
        arrastre.current = { modo: 'tam', sx: p.x, sy: p.y, c: { ...capaSel } };
        (e.target as Element).setPointerCapture(e.pointerId);
        return;
      }
    }
    for (let i = pagina.capas.length - 1; i >= 0; i--) {
      const c = pagina.capas[i];
      if (!c.visible || c.bloqueada) continue;
      const b = caja(ctx, c);
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
        setSel(c.id);
        guardarHistoria();
        arrastre.current = { modo: 'mover', sx: p.x, sy: p.y, c: { ...c } };
        (e.target as Element).setPointerCapture(e.pointerId);
        return;
      }
    }
    setSel(null);
  };
  const alMover = (e: React.PointerEvent) => {
    const a = arrastre.current;
    if (!a || !pagina) return;
    const p = punto(e);
    const dx = p.x - a.sx;
    const dy = p.y - a.sy;
    if (a.modo === 'mover') moverSinHistoria(a.c.id, { x: Math.round(a.c.x + dx), y: Math.round(a.c.y + dy) });
    else if (a.c.tipo === 'texto') {
      const w = Math.max(80, a.c.w + dx);
      moverSinHistoria(a.c.id, { w: Math.round(w), tam: Math.max(12, Math.round((a.c.tam || 48) * (w / a.c.w))) });
    } else moverSinHistoria(a.c.id, { w: Math.max(30, Math.round(a.c.w + dx)), h: Math.max(30, Math.round(a.c.h + dy)) });
  };
  const alSoltar = () => {
    arrastre.current = null;
  };

  // Suprimir borra la capa elegida (si no se está escribiendo)
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(el?.tagName || '')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) borrarCapa(sel);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) rehacer();
        else deshacer();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        rehacer();
      }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });

  const borrarCapa = (id: string) => {
    mutar((ps) => ps.map((p, i) => (i !== pag ? p : { ...p, capas: p.capas.filter((c) => c.id !== id) })));
    setSel(null);
  };
  const mover = (id: string, dir: -1 | 1) =>
    mutar((ps) =>
      ps.map((p, i) => {
        if (i !== pag) return p;
        const k = p.capas.findIndex((c) => c.id === id);
        const n = k + dir;
        if (k < 0 || n < 0 || n >= p.capas.length) return p;
        const capas = [...p.capas];
        [capas[k], capas[n]] = [capas[n], capas[k]];
        return { ...p, capas };
      })
    );
  const agregar = (c: Capa) => {
    mutar((ps) => ps.map((p, i) => (i === pag ? { ...p, capas: [...p.capas, c] } : p)));
    setSel(c.id);
  };
  // cambia el estilo de la historia conservando sus textos y su foto
  const [estiloAct, setEstiloAct] = useState<string>(datos?.estiloHistoria || 'clasica');
  const [famHist, setFamHist] = useState<string>(datos?.fuenteHistoria || 'marca');
  const [escHist, setEscHist] = useState<number>(Number(datos?.tamHistoria) || 1);
  const aplicarEstilo = (estilo: string, familia = famHist, escala = escHist) => {
    if (!pagina) return;
    setEstiloAct(estilo);
    setFamHist(familia);
    setEscHist(escala);
    const por = (n: string) => pagina.capas.find((c) => c.nombre === n);
    const acento = marca?.colorAcento && HEX.test(marca.colorAcento) ? marca.colorAcento : '#0E82EC';
    const nueva = plantillaHistoria(estilo, {
      titulo: por('Título')?.texto || '',
      lineas: pagina.capas.filter((c) => /^Línea \d/.test(c.nombre)).map((c) => c.texto || ''),
      cierre: por('Botón')?.texto || '',
      nombre: por('Marca')?.texto || (marca?.nombre || '').toUpperCase(),
      acento,
      fondo: marca?.colorFondo && HEX.test(marca.colorFondo) ? marca.colorFondo : '#0b1020',
      texto: '#ffffff',
      foto: pagina.capas.find((c) => c.nombre === 'Foto')?.src,
      logo: marca?.logoPath ? publica(marca.logoPath) : '',
      familia,
      escala,
    });
    mutar((ps) => ps.map((p, i) => (i === pag ? nueva : p)));
    setSel(null);
  };
  const esHistoria = !!pagina && pagina.alto > pagina.ancho;
  const agregarTexto = () =>
    agregar({ id: uid(), tipo: 'texto', nombre: 'Texto nuevo', x: 80, y: Math.round((pagina?.alto || 1080) / 2), w: 900, h: 0, visible: true, texto: 'Texto nuevo', tam: 80, peso: 800, color: '#ffffff', sombra: true });
  const agregarForma = () =>
    agregar({ id: uid(), tipo: 'forma', nombre: 'Forma', x: 80, y: 300, w: 400, h: 120, visible: true, relleno: marca?.colorAcento || '#0E82EC', radio: 24 });
  const usarImagen = (src: string) => {
    cargarImagen(src);
    if (selector === 'reemplazar' && capaSel?.tipo === 'imagen') cambiarCapa(capaSel.id, { src });
    else agregar({ id: uid(), tipo: 'imagen', nombre: 'Imagen', x: 140, y: 300, w: 800, h: 800, visible: true, src, ajuste: 'contain' });
    setSelector(null);
  };

  const guardar = async () => {
    if (!paginas) return;
    setGuardando(true);
    try {
      const medios: { id: string; path: string }[] = [];
      for (const [i, pg] of paginas.entries()) {
        const cv = document.createElement('canvas');
        cv.width = pg.ancho;
        cv.height = pg.alto;
        dibujarPagina(cv.getContext('2d')!, pg, imgs.current);
        const blob: Blob | null = await new Promise((r) => cv.toBlob(r, 'image/png'));
        if (!blob) throw new Error('No se pudo armar la imagen');
        const form = new FormData();
        form.append('file', new File([blob], `${pieza.titulo.replace(/[^\w\-]+/g, '_').slice(0, 40)}-${i + 1}.png`, { type: 'image/png' }));
        const r = await fetch('/media/upload-simple', { method: 'POST', body: form });
        const m = await r.json().catch(() => null);
        if (!r.ok || !m?.id) throw new Error('No se pudo subir la imagen');
        await fetch(`/media/${m.id}/editar`, { method: 'POST', body: JSON.stringify({ customerId: pieza.customerId }) });
        medios.push({ id: m.id, path: m.path });
      }
      const r = await fetch(`/cns/piezas/${pieza.id}/imagenes`, { method: 'POST', body: JSON.stringify({ medios, capas: { paginas } }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.message || 'No se pudo guardar la pieza');
      toaster.show('Imagen guardada (y actualizada en sus borradores)', 'success');
      onGuardado();
      onCerrar();
    } catch (e: any) {
      toaster.show(e?.message || 'No se pudo guardar', 'warning');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[600] bg-black/70 flex flex-col p-[6px] md:p-[10px]">
      <div className="flex-1 min-h-0 rounded-[14px] bg-newBgColorInner border border-newTableBorder flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-[10px] px-[16px] py-[10px] border-b border-newTableBorder flex-wrap">
          <div className="flex flex-col min-w-0">
            <span className="text-[16px] font-[700] truncate">Editar por capas · {pieza.titulo}</span>
            <span className="text-[11px] opacity-60">Tocá un elemento para moverlo, el cuadrito azul de la esquina cambia el tamaño, Suprimir lo borra.</span>
          </div>
          <div className="flex items-center gap-[8px]">
            <button className={boton} onClick={deshacer} disabled={!pasado.current.length || guardando} title="Ctrl+Z">
              ↶ Deshacer
            </button>
            <button className={boton} onClick={rehacer} disabled={!futuro.current.length || guardando} title="Ctrl+Y">
              ↷ Rehacer
            </button>
            <button className={botonP} onClick={guardar} disabled={guardando || !paginas}>
              {guardando ? 'Guardando...' : 'Guardar imagen'}
            </button>
            <button className={boton} onClick={onCerrar} disabled={guardando}>
              Cerrar
            </button>
          </div>
        </div>

        {!paginas || !pagina ? (
          <div className="flex-1 flex items-center justify-center opacity-70 text-[14px]">Cargando el editor…</div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(420px,34%)]">
            <div className="min-h-0 flex flex-col items-center justify-center gap-[8px] p-[8px] overflow-auto bg-black/10">
              {paginas.length > 1 && (
                <div className="flex gap-[6px] flex-wrap justify-center">
                  {paginas.map((_, i) => (
                    <button key={i} className={`${boton} ${i === pag ? '!border-[#0E82EC] !text-[#0E82EC]' : ''}`} onClick={() => { setPag(i); setSel(null); }}>
                      Página {i + 1}
                    </button>
                  ))}
                </div>
              )}
              <canvas
                ref={canvasRef}
                onPointerDown={alBajar}
                onPointerMove={alMover}
                onPointerUp={alSoltar}
                onDoubleClick={() => areaTexto.current?.focus()}
                className="rounded-[8px] shadow-lg touch-none cursor-move"
                style={{ aspectRatio: `${pagina.ancho} / ${pagina.alto}`, height: pagina.alto > pagina.ancho ? 'calc(100vh - 150px)' : undefined, width: pagina.alto > pagina.ancho ? 'auto' : 'min(100%, calc(100vh - 190px))', maxWidth: '100%' }}
              />
            </div>

            <div className="min-h-0 overflow-y-auto border-s border-newTableBorder p-[12px] flex flex-col gap-[12px]">
              <div className="flex flex-wrap gap-[6px]">
                <button className={boton} onClick={agregarTexto}>+ Texto</button>
                <button className={boton} onClick={() => setSelector('agregar')}>+ Imagen</button>
                <button className={boton} onClick={agregarForma}>+ Forma</button>
                {marca?.logoPath && (
                  <button className={boton} onClick={() => usarImagen(publica(marca.logoPath))}>+ Logo</button>
                )}
              </div>

              {selector && (
                <Biblioteca cliente={pieza.customerId} onElegir={usarImagen} onCerrar={() => setSelector(null)} />
              )}

              {esHistoria && (
                <div className="flex flex-col gap-[6px]">
                  <span className="text-[12px] font-[700] opacity-70">ESTILOS DE HISTORIA (conservan tu texto y tu foto)</span>
                  <div className="grid grid-cols-3 gap-[6px]">
                    {ESTILOS_HISTORIA.map(([id, nombre]) => (
                      <button key={id} className={`${boton} ${estiloAct === id ? '!border-[#0E82EC]' : ''}`} onClick={() => aplicarEstilo(id)}>
                        {nombre}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-[8px] flex-wrap items-center">
                    <select className={`${campo} !w-auto`} value={famHist} onChange={(e) => aplicarEstilo(estiloAct, e.target.value, escHist)}>
                      <option value="marca">Letra de la marca</option>
                      <option value="bebas">Bebas</option>
                      <option value="manrope">Manrope</option>
                    </select>
                    <select className={`${campo} !w-auto`} value={escHist} onChange={(e) => aplicarEstilo(estiloAct, famHist, Number(e.target.value))}>
                      <option value={0.8}>Letras chicas</option>
                      <option value={1}>Letras normales</option>
                      <option value={1.2}>Letras grandes</option>
                      <option value={1.4}>Letras extra grandes</option>
                    </select>
                  </div>
                  <span className="text-[11px] opacity-60">Cambiar el estilo, la letra o el tamaño vuelve a armar el diseño con tu texto y tu foto.</span>
                </div>
              )}

              <label className="flex items-center gap-[8px] text-[14px]">
                Fondo de la página
                <input type="color" value={HEX.test(pagina.fondo) ? pagina.fondo : '#000000'} onChange={(e) => cambiarPagina({ fondo: e.target.value })} />
              </label>

              <div className="flex flex-col gap-[4px]">
                <span className="text-[11px] font-[700] opacity-70">CAPAS (la de arriba está al frente)</span>
                {[...pagina.capas].reverse().map((c) => (
                  <div key={c.id} onClick={() => setSel(c.id)} className={`flex items-center gap-[8px] px-[10px] py-[6px] rounded-[8px] border cursor-pointer text-[14px] ${sel === c.id ? 'border-[#0E82EC] bg-[#0E82EC]/10' : 'border-newTableBorder'}`}>
                    <button title={c.visible ? 'Ocultar' : 'Mostrar'} onClick={(e) => { e.stopPropagation(); cambiarCapa(c.id, { visible: !c.visible }); }}>
                      {c.visible ? '👁' : '🚫'}
                    </button>
                    <span className="flex-1 truncate">{c.tipo === 'texto' ? (c.texto || '').split('\n')[0].slice(0, 28) || c.nombre : c.nombre}</span>
                    <button title="Subir" className="w-[30px] h-[30px] rounded-[6px] border border-newTableBorder" onClick={(e) => { e.stopPropagation(); mover(c.id, 1); }}>↑</button>
                    <button title="Bajar" className="w-[30px] h-[30px] rounded-[6px] border border-newTableBorder" onClick={(e) => { e.stopPropagation(); mover(c.id, -1); }}>↓</button>
                    <button title="Borrar" className="h-[30px] px-[10px] rounded-[6px] border border-red-400 text-red-400 font-[600]" onClick={(e) => { e.stopPropagation(); borrarCapa(c.id); }}>Borrar</button>
                  </div>
                ))}
              </div>

              {capaSel && (
                <div className="flex flex-col gap-[8px] p-[10px] rounded-[10px] border border-newTableBorder">
                  <div className="flex items-center justify-between gap-[8px]">
                    <span className="text-[12px] font-[700] opacity-70">{capaSel.nombre.toUpperCase()}</span>
                    <button className="h-[34px] px-[14px] rounded-[8px] border border-red-400 text-red-400 text-[14px] font-[600]" onClick={() => borrarCapa(capaSel.id)}>
                      Borrar elemento
                    </button>
                  </div>
                  {capaSel.tipo === 'texto' && (
                    <>
                      <textarea ref={areaTexto} className={`${campo} resize-y`} rows={3} value={capaSel.texto || ''} onChange={(e) => cambiarCapa(capaSel.id, { texto: e.target.value })} />
                      <Rango etiqueta="Tamaño" min={12} max={300} valor={capaSel.tam || 48} onCambio={(v) => cambiarCapa(capaSel.id, { tam: v })} />
                      <select className={`${campo} !w-auto`} value={capaSel.familia || 'marca'} onChange={(e) => cambiarCapa(capaSel.id, { familia: e.target.value === 'marca' ? undefined : (e.target.value as any) })}>
                        <option value="marca">Letra de la marca</option>
                        <option value="bebas">Bebas</option>
                        <option value="manrope">Manrope</option>
                      </select>
                      <div className="flex gap-[8px] items-center flex-wrap">
                        <label className="text-[12px] flex items-center gap-[6px]">Color <input type="color" value={HEX.test(capaSel.color || '') ? capaSel.color! : '#ffffff'} onChange={(e) => cambiarCapa(capaSel.id, { color: e.target.value })} /></label>
                        <select className={`${campo} !w-auto`} value={capaSel.peso || 400} onChange={(e) => cambiarCapa(capaSel.id, { peso: Number(e.target.value) })}>
                          <option value={400}>Normal</option>
                          <option value={600}>Seminegrita</option>
                          <option value={800}>Negrita</option>
                        </select>
                        <select className={`${campo} !w-auto`} value={capaSel.alinear || 'left'} onChange={(e) => cambiarCapa(capaSel.id, { alinear: e.target.value as any })}>
                          <option value="left">Izquierda</option>
                          <option value="center">Centro</option>
                          <option value="right">Derecha</option>
                        </select>
                      </div>
                      <label className="text-[12px] flex items-center gap-[6px]"><input type="checkbox" checked={!!capaSel.mayus} onChange={(e) => cambiarCapa(capaSel.id, { mayus: e.target.checked })} /> Todo en mayúsculas</label>
                      <label className="text-[12px] flex items-center gap-[6px]"><input type="checkbox" checked={!!capaSel.sombra} onChange={(e) => cambiarCapa(capaSel.id, { sombra: e.target.checked })} /> Sombra</label>
                      <label className="text-[12px] flex items-center gap-[6px]">
                        <input type="checkbox" checked={!!capaSel.fondo} onChange={(e) => cambiarCapa(capaSel.id, { fondo: e.target.checked ? marca?.colorAcento || '#0E82EC' : undefined })} /> Con fondo (botón)
                        {capaSel.fondo && <input type="color" value={HEX.test(capaSel.fondo) ? capaSel.fondo : '#0E82EC'} onChange={(e) => cambiarCapa(capaSel.id, { fondo: e.target.value })} />}
                      </label>
                      <Rango etiqueta="Ancho del texto" min={100} max={pagina.ancho} valor={capaSel.w} onCambio={(v) => cambiarCapa(capaSel.id, { w: v })} />
                    </>
                  )}
                  {capaSel.tipo === 'forma' && (
                    <>
                      <label className="text-[12px] flex items-center gap-[6px]">Color <input type="color" value={HEX.test(capaSel.relleno || '') ? capaSel.relleno! : '#0E82EC'} onChange={(e) => cambiarCapa(capaSel.id, { relleno: e.target.value })} /></label>
                      <Rango etiqueta="Redondeo" min={0} max={200} valor={capaSel.radio || 0} onCambio={(v) => cambiarCapa(capaSel.id, { radio: v })} />
                    </>
                  )}
                  {capaSel.tipo === 'imagen' && (
                    <>
                      <button className={boton} onClick={() => setSelector('reemplazar')}>Cambiar imagen</button>
                      <select className={campo} value={capaSel.ajuste || 'cover'} onChange={(e) => cambiarCapa(capaSel.id, { ajuste: e.target.value as any })}>
                        <option value="cover">Llenar el recuadro</option>
                        <option value="contain">Mostrar entera</option>
                      </select>
                      <Rango etiqueta="Desenfoque" min={0} max={80} valor={capaSel.desenfoque || 0} onCambio={(v) => cambiarCapa(capaSel.id, { desenfoque: v })} />
                      <Rango etiqueta="Brillo %" min={20} max={150} valor={Math.round((capaSel.brillo ?? 1) * 100)} onCambio={(v) => cambiarCapa(capaSel.id, { brillo: v / 100 })} />
                    </>
                  )}
                  <Rango etiqueta="Transparencia %" min={0} max={100} valor={Math.round((1 - (capaSel.opacidad ?? 1)) * 100)} onCambio={(v) => cambiarCapa(capaSel.id, { opacidad: 1 - v / 100 })} />
                </div>
              )}
              <span className="text-[11px] opacity-60">Al guardar, la imagen reemplaza a la de la pieza y a la de sus borradores en el calendario. Las capas quedan guardadas para seguir editando.</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const Rango: FC<{ etiqueta: string; min: number; max: number; valor: number; onCambio: (v: number) => void }> = ({ etiqueta, min, max, valor, onCambio }) => (
  <label className="flex items-center gap-[8px] text-[12px]">
    <span className="w-[120px] shrink-0 text-[13px]">{etiqueta}</span>
    <input type="range" min={min} max={max} value={valor} onChange={(e) => onCambio(Number(e.target.value))} className="flex-1" />
    <span className="w-[34px] text-end opacity-70">{valor}</span>
  </label>
);

/** Imágenes de la biblioteca del cliente para sumar o reemplazar. */
const Biblioteca: FC<{ cliente: string; onElegir: (src: string) => void; onCerrar: () => void }> = ({ cliente, onElegir, onCerrar }) => {
  const fetch = useFetch();
  const { data } = useSWR<{ id: string; path: string; name: string }[]>(`editor-biblioteca-${cliente}`, async () => {
    const todas: any[] = [];
    for (let pagina = 1; pagina <= 4; pagina++) {
      const j = await (await fetch(`/media?page=${pagina}&cliente=${cliente}`)).json().catch(() => ({}));
      todas.push(...(j?.results || []));
      if (!j?.pages || pagina >= j.pages) break;
    }
    return todas.filter((m) => !/\.(mp4|mov|webm|m4v)(\?|$)/i.test(m.path));
  });
  return (
    <div className="flex flex-col gap-[6px] p-[8px] rounded-[10px] border border-[#0E82EC]/40">
      <div className="flex items-center justify-between text-[12px]">
        <span>Elegí una imagen de la biblioteca</span>
        <button className="underline" onClick={onCerrar}>Cerrar</button>
      </div>
      {!data ? (
        <span className="text-[12px] opacity-60">Cargando…</span>
      ) : !data.length ? (
        <span className="text-[12px] opacity-60">Este cliente no tiene imágenes en la biblioteca.</span>
      ) : (
        <div className="grid grid-cols-4 gap-[5px] max-h-[220px] overflow-y-auto">
          {data.map((m) => (
            <button key={m.id} type="button" className="aspect-square rounded-[6px] overflow-hidden border border-transparent hover:border-[#0E82EC]" onClick={() => onElegir(m.path)}>
              <img src={m.path} alt="" loading="lazy" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
