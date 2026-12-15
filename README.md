# Laboratorio: gestionar lo abierto
Rama suelta (sin la app). Descarga velas de 1 h y funding del archivo público de Binance y los deja en la rama `datos-1h`,
para estudiar qué hacer con cada corto abierto de CENTINELA (mantener, acercar el stop, cerrar, añadir).

## Resultados (15/12/2026)
Réplica de CENTINELA con H v3, 913 operaciones. Elegido con 2021-2024 y examinado una vez con 2025-2026. Rentabilidad anual (peor bache):

| Regla | 2021-2024 | 2025-2026 |
|---|---|---|
| Como ahora | 22,8 % (13,4) | 18,8 % (11,2) |
| Semáforo apagado: cierra todos | 23,5 % (9,3) | 21,9 % (9,9) |
| Añade a 0,5 R con semáforo en verde | 32,7 % (14,3) | 29,4 % (14,0) |
| Las dos | 33,5 % (11,1) | 33,8 % (11,0) |
| Control: posiciones del 15 % en vez del 10 % | 30,6 % (17,0) | 27,8 % (12,7) |

R = distancia de la entrada al stop inicial. Las dos juntas empeoran 2026 (2,8 % frente a 7,1 %). `estudio/` lee las velas de la rama `datos-1h`.
