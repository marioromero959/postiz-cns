#!/bin/bash
# Control de la VPS (CNS): corre cada 5 minutos desde el crontab del usuario.
#  - Si el backend de Postiz no responde dos veces seguidas, lo reinicia (a veces se cuelga al arrancar).
#  - Si el disco pasa del 85%, borra imágenes de Docker sin uso y la caché de compilación.
# Todo queda en ~/monitor-cns.log.
LOG="$HOME/monitor-cns.log"
ESTADO="$HOME/.monitor-cns-fallas"
ahora() { date '+%Y-%m-%d %H:%M:%S'; }

# Backend de Postiz: 401 o 200 = vivo; 502/000 = caído
codigo=$(curl -s -o /dev/null -m 20 -w '%{http_code}' http://127.0.0.1:4007/api/cns/estilos)
if [ "$codigo" = "502" ] || [ "$codigo" = "000" ] || [ "$codigo" = "504" ]; then
  fallas=$(( $(cat "$ESTADO" 2>/dev/null || echo 0) + 1 ))
  echo "$fallas" > "$ESTADO"
  if [ "$fallas" -ge 2 ]; then
    echo "$(ahora) backend de Postiz no responde ($codigo): reinicio" >> "$LOG"
    docker exec postiz pm2 restart backend >/dev/null 2>&1
    echo 0 > "$ESTADO"
  fi
else
  echo 0 > "$ESTADO"
fi

# Disco
uso=$(df --output=pcent / | tail -1 | tr -dc '0-9')
if [ "${uso:-0}" -ge 85 ]; then
  echo "$(ahora) disco al ${uso}%: limpio imágenes sin uso" >> "$LOG"
  docker image prune -f >/dev/null 2>&1
  docker builder prune -f >/dev/null 2>&1
  echo "$(ahora) disco después de limpiar: $(df --output=pcent / | tail -1 | tr -d ' ')" >> "$LOG"
fi

# que el log no crezca sin fin
tail -n 500 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
