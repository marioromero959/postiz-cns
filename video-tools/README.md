# video-tools (CNS)

Servicio interno de Postiz para editar videos. Corre en la red de Docker de Postiz, sin puertos publicados.

| Herramienta en Postiz | Programa | Licencia | Uso |
|---|---|---|---|
| Subtítulos automáticos | [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner) 1.4.2 | GPL-3.0 | sin modificar, por línea de comandos |
| Clips cortos de un video largo | [AutoClip](https://github.com/zhouxiaoka/autoclip) (autoclip-mcp 1.6.3) | MIT | sin modificar, por línea de comandos |
| Transcripción | [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (modelo `small`) | MIT | librería |

La IA (corregir subtítulos, elegir momentos) usa OpenRouter con `LLM_API_KEY`, `LLM_BASE_URL` y `LLM_MODEL`.
Los estilos de subtítulos de CNS están en `estilos/`.

Límites conocidos:
- AutoClip escribe sus títulos y descripciones solo en chino o inglés; Postiz usa únicamente los videos, cuyos subtítulos quedan en el idioma original.
- En el VPS (2 CPU) un video de 10 minutos puede tardar 10 a 20 minutos en recortarse.
