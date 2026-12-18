# Crussader — contexto para agentes

Léelo antes de hacer nada.

## Cómo quiero que trabajes
- Respóndeme en español, directo y sin rodeos ni exceso de avisos.
- Cuando digo «no hagas nada» o «solo estoy pensando», no toques código: solo analiza o responde.
- No metas limitaciones ni bloqueos que yo no haya pedido.
- No ajustes las pruebas hasta que el pasado salga genial: una mejora vale si funciona en los dos periodos (último año y 2022) y no depende de un número exacto.
- Nunca pegues ni me pidas claves de API en el chat (van en Integraciones de la app). No ejecutes SQL destructivo sin que lo pida.
- Explícame las cosas de trading de forma sencilla: no sé mucho del tema.
- Nada de esto es asesoramiento financiero; las decisiones son mías.

## Proyecto y despliegue
- Stack: Next.js 16, React 19, Prisma 7, base de datos Neon (proyecto `long-surf-54880679`, rama `production`).
- Solo opera producción: rama `main` → Vercel (proyecto `crs-learning`) → www.crussader.com. La app de trading vive en trading.crussader.com (PWA instalada en el iPhone). La rama `dev` es preview y no opera.
- Flujo: trabajar en `dev`, hacer push a `dev`, merge de `origin/main` y `git push origin HEAD:main`. Comprobar el despliegue con `gh api …/deployments?sha=`.
- Los agentes se despiertan con GitHub Actions: `trading-tick.yml` llama a `/api/trading/health` cada 5 min (a veces con retraso; se puede lanzar a mano con `workflow_dispatch`).
- Trabajos diarios: `lib/app/daily-jobs.ts` (admite `onDay` para pruebas puntuales).
- FARO (IA) está desconectado hasta nuevo aviso. Oportunidades está oculta.

## Dinero real
- Copio ENJAMBRE x3 en Kraken Futures (derivados) con apalancamiento. El importe asignado y el apalancamiento cambian: no los des por fijos, consúltalos en la app o la base de datos.
- La copia pone stops reales en Kraken, máximo 3 cortos nuevos por hora y tamaño = 10 % de (asignado + resultado).
- 16/12/2026: ningún agente va apalancado (los virtuales operan a x1); el apalancamiento lo elige cada usuario en su copia (Mi cartera → gestionar, x1-x5). La copia real de CENTINELA está a x5.
- 17/12/2026: CENTINELA usa el detector de volatilidad para el VOLUMEN (no el apalancamiento): ×1,2 de su tamaño en épocas tranquilas o normales y ×0,6 en las agitadas (`volSizing: "V v1"`, `volumeFactor` en lib/trading/detectores/volatilidad.ts), en el agente y en la copia. Laboratorio: equivale a x6 con la mitad en agitado → ×20,5 frente a ×14,8 y caída 24 % frente a 27 %. Probado y descartado (17/12): semáforo cada 1/4/12 h o combinado con el diario; rango del día para tamaño (= apostar más al azar); no entrar según la volatilidad.
- GESTOR de cartera «O v2» (16/12/2026, `lib/trading/gestor/reserva.ts`, tablas `trading_gold_reserve` y `trading_gold_reserve_log`): 70 % de las copias de cortos en real en oro al contado (PAXG/EUR) y 30 % en euros como garantía (más si los cortos abiertos lo necesitan), reajustando si el desfase pasa del 10 %. Descartados: oro con futuros (8-16 %/año de financiación) y vender el oro cada vez que el semáforo activa a CENTINELA (50-86 cambios al año). Por ahora SIMULADO (no envía órdenes). Antes de pasarlo a real: confirmar con Kraken cómo convive el oro con la garantía de los cortos y el coste. 17/12/2026: preparado el modo real (conexión «Kraken (cuenta normal)», id `kraken_spot`; euros entre futuros y la cuenta normal con `transfer` de Kraken Futures y la clave de futuros con permiso de retiradas). Se activa a mano (`trading_gold_reserve.mode = 'real'`) tras la prueba pequeña (`/api/trading/gestor/prueba-oro`). En real desde el 17/12/2026 12:15. Copia de TRAMOS al contado (17/12/2026): «Kraken (cuenta normal)» puede ser el exchange de la cartera (sin funding; BNB no está). Si a la copia le faltan euros, el gestor vende oro (`goldForCopy`) y deja los euros en la cuenta normal; el objetivo de oro resta lo invertido al contado. Lab 2021-26 (con funding en futuros / sin él al contado): TRAMOS sin doblar ×7,9 / ×11,7; doblando a +10 % ×35 / ×65. Pendiente: el doble de TRAMOS con el dinero del oro. 18/12/2026: el gestor YA NO COMPRA oro (`BUY_GOLD = false`): con la comisión real (0,8 % a mercado) los ~110 reajustes al año pierden (lab aparcar*.py: CENTINELA x5 sola ×14,8; +70 % oro ×8,8; con 0,25 % ×18,3; S&P/Nasdaq no se pueden vender por API ni con la bolsa cerrada). El oro comprado se queda y solo se vende si los cortos necesitan garantía. Idea siguiente: que el gestor elija también qué agente activar según dónde esté la mejor oportunidad.

## Agentes
- Detector de fase: Bitcoin por encima de sus medias de 200 y 50 días y del precio de hace 10 días = ataque; si no, defensa.
- En defensa solo operan en corto: ENJAMBRE (x1, x2, x3, funding), OLEADA y REBOTE. Los de compra solo operan en ataque.
- OLEADA (virtual, en evaluación): ENJAMBRE con x2 que, cuando un corto ya gana lo que arriesgaba (1 R), abre otro corto igual en la misma moneda y pone el stop de los dos en la entrada del primero. En simulación supera a ENJAMBRE x3 en rentabilidad y caída máxima, tanto en el último año como en 2022. Se puede copiar en real; la idea es verlo unas semanas en vivo frente a ENJAMBRE x3.

- RESORTE S&P y RESORTE NASDAQ (17/12/2026, virtuales; lib/trading/chip, estrategia «resorte»): índice siempre x1 y otro x1 a crédito cuando el RSI de 2 sesiones < 5 y sigue sobre su media de 200; el extra sale al volver sobre la media de 5. Lab 1995-2026 (scripts/trading/mercados/resorte.py): mejora a aguantar en EE. UU. (S&P 2 de 3 décadas, Nasdaq 3 de 3, misma caída); en Europa y Japón no. TRAMOS en bolsa: peor que aguantar en los 7 índices. En real: base al contado (SPYx/QQQx solo por «Convert» de kraken.com, no por API) y el extra en PF_SPYXUSD / PF_QQQXUSD (funding muy variable: −100 % a +40 %/año por meses; últimos 90 días +15 % y +10 %).

## Simulador
Código: `lib/trading/lab/swarm.ts` + `app/api/trading/lab/swarm/route.ts`; resultados en la tabla `trading_lab_results`.

Conclusiones de las pruebas (último año y 2022, mismo riesgo en euros):
- Solo mejora con claridad «añadir a la que funciona» (= OLEADA).
- Igual que ahora: stop a la entrada al ganar 1 R (gana igual, algo menos de caída), dejar correr, salir en el pánico, stop de grupo.
- Peor: tiro corto (stop y objetivo pegados), segunda oportunidad, tamaño según la confianza, solo si varias monedas rompen a la vez, solo ciertas horas, cubrir cada corto con un largo.
- Mixto (mejora en un periodo y no en el otro): stop ancho que se estrecha con el tiempo, stop por ATR, usar el barrido de cortos para salir o no entrar.

### Gestionar lo abierto (15/12/2026)
Estudio en `scripts/trading/abiertas/` (velas de 1 h en la rama `datos-1h`): 913 cortos de CENTINELA con H v3, regla elegida con 2021-2024 y examinada con 2025-2026. Rentabilidad al año (peor bache):
- Como ahora: 22,8 % (13,4) y 18,8 % (11,2).
- Cerrar todo al apagarse el semáforo: 23,5 % (9,3) y 21,9 % (9,9). Baja el bache; que gane más no está demostrado.
- Aumentar una vez a 0,5 R con el semáforo en «flojo»: 32,7 % (14,3) y 29,4 % (14,0).
- Las dos: 33,5 % (11,1) y 33,8 % (11,0), pero en 2026 sola va peor (2,8 % frente a 7,1 %).
- Control, posiciones del 15 % en vez del 10 %: 30,6 % (17,0) y 27,8 % (12,7): parte de la mejora de aumentar es apostar más.
- No separan bien cuándo salir: ganancia acumulada, rebote desde el mínimo, horas abierta ni volumen. Sí: semáforo y funding de la moneda.

GESTOR (`lib/trading/gestor/`, tabla `trading_position_advice`, pantalla /admin/agentes): aplica las dos reglas a los cortos de CENTINELA y apunta qué haría y qué pasó. Solo opina; no mueve posiciones.

## Análisis de Bitcoin
Datos de Binance descargados con los workflows `btc-data.yml` y `coins-data.yml` a las ramas `datos-btc` y `datos-coins`.
- El pánico (caída fuerte con volumen y liquidaciones) no sirve para comprar: en 2018 y 2022 falló siempre.
- El barrido de cortos (interés abierto −7 % en 24 h, funding medio negativo y precio aguantando) sí se sostiene: ~10-15 señales al año, con ganancia media positiva por operación en 2022 y en el último año.

## Pendiente / ideas
- Mejorar/optimizar TRAMOS (15/12/2026, fundamental): en el último año bajista ganó +15 % (el mercado −53 %) entrando solo en los tramos de subida. Probar el GESTOR al revés (aumentar el tramo que ya gana) y algo de apalancamiento (x1,5–x2) contando el funding.
- Mejoras de la web de agentes (15/12/2026), en este orden: (1) semáforo en el panel izquierdo, estados de «Mi cartera» (Operando / En pausa / Sin capital) y descripciones sin referencias a otros agentes — hecho; (2) un gráfico unificado para toda la app (rentabilidad % o valor €, mismo selector de periodo, tooltip flotante que no mueve nada); (3) páginas de agentes sin tarjetas, con gráfico de rentabilidad, «Cómo opera» como botón con ventana y pestañas Abiertas · Cerradas · Historial (historial = abiertas y cerradas juntas); (4) gráfico de la previsión del semáforo frente a lo que pasó; (5) al final, EQUIPOS copiables: contratas un equipo (semáforo + agentes + gestores) con un presupuesto y va metiendo a un agente u otro.
- Laterales (15/12/2026): cerrado como «fuera del mercado». Ni los agentes actuales, ni la vuelta a la media, ni la rejilla de órdenes, ni rellenar con bolsa/oro/divisas (58 productos desde 2015) ganan en los días laterales de cripto (scripts/trading/abiertas/grid.py en el estudio, scripts/trading/mercados/).
- Un agente por estado del SEMÁFORO (15/12/2026): el objetivo final es que, según el semáforo, entre el de cortos (CENTINELA en «flojo»), el de laterales o el alcista (en «fuerte»). En curso: CENTINELA de largos frente a TRAMOS en el laboratorio. Justo después: un agente de laterales (hoy en «lateral» no opera nadie).
- Ver OLEADA en vivo frente a ENJAMBRE x3.
- Comprobar si las demás monedas suben con retraso respecto a Bitcoin tras el barrido de cortos.
- Probar ENJAMBRE y OLEADA en S&P 500, Nasdaq, oro y euro-dólar (Kraken tiene perpetuos de índices, acciones tokenizadas y divisas para la UE).
- Fichas de agente como producto (10/12/2026): boceto aprobado en https://claude.ai/artifact/D9Go1mapWGsdXnc2DARaf4 — pills (mercado, activos, perfil), descripción corta, cifras grandes (rentabilidad, peor caída, meses en positivo, marcando simulado/real), gráfica del saldo, «Si pones X €…» en euros, riesgo en barras, operaciones/semana, tiempo en vivo y simulado, estado de ahora y botones seguir en virtual / copiar con dinero real.
- Repartir/retirar dinero de una copia (11/12/2026): sin preguntas; lo invertido en posiciones abiertas queda bloqueado (no se puede retirar ni se cierra al retirar). Hoy «Retirar todo» cierra las posiciones (con aviso).
- UX general (11/12/2026): al buscar o escribir en un campo la pantalla se amplía (zoom de iOS: inputs < 16 px); revisar el zoom en todas las páginas. Controlar los scroll para que no quede nada sin mostrar. Gráficos con estilos distintos: unificarlos.
- Estructura base común entre Trading y Finanzas (cabecera con flecha de atrás en las subpantallas, como ya hace Finanzas).
- Después: quitar las barras de arriba y abajo; arriba dos botones flotantes (izquierda: menú o atrás; derecha: notificaciones) y abajo una barra flotante tipo Instagram («liquid»). Hecho el 11/12/2026 con cristal translúcido (CSS); el Liquid Glass de verdad, cuando haya app nativa (en la PWA, Safari no permite la refracción).
- Agentes: un solo ENJAMBRE; el nuevo con otro nombre; selector «públicos / de prueba» (solo para el admin), con los descartados y los que aún no operan en «de prueba»; quitar la pestaña «Decisiones»; flecha de atrás (no menú) en la cabecera de la ficha de un agente.
- Pantalla para repartir el dinero entre agentes (11/12/2026): que se entienda sin preguntar. Arriba: tienes en Kraken, comprometido en operaciones abiertas (por agente), asignado a agentes (también los pausados) y libre para repartir; frases de qué puedes hacer (p. ej. bajar el importe de un agente en pausa sin cerrar nada). Reparto en % entre como mucho tres agentes con un triángulo arrastrable (barra si son dos) y los % y € editables. Borrador en /trading/laboratorio («Repartir el dinero»). Además, que una copia en pausa cuente como asignado solo lo que tiene abierto.
- (17/12/2026: hecha con el diseño de Miguel, https://claude.ai/artifact/H6Z73HAjDgzsmAECYJ5FjN — franja de la cuenta conectada, tabla de comisiones en cripto, bolsa; un solo aviso claro si el bróker no responde.) Antes: rehacer la pantalla de Conexiones (Integraciones) entera: se ve mal y es incongruente con el resto de la app (usar el kit de components/trading/ui.tsx). En concreto, los errores: la ficha de Kraken Futures repite el mismo mensaje técnico en cada bloque («Kraken Futures devolvió una respuesta ilegible.», de lib/brokers/adapters/kraken/api.ts) y deja las cifras en «…»; debería mostrar un solo aviso claro (qué pasa, si es de Kraken o nuestro, que el dinero y los stops siguen en Kraken), lo último leído con su hora y un botón de reintentar.
