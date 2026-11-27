# Planilla Renta Fija Argentina (Google Sheets + Apps Script)

Un solo archivo, [`RentaFijaArgentina.gs`](RentaFijaArgentina.gs), que convierte cualquier Google Sheets en un tablero de bonos, ONs y letras argentinas con **datos en vivo**: precio, TIR, TEM, TNA, paridad, duration, rating, próximo pago y flujo de cobros.

- Gratis y sin claves. Los datos salen del mismo motor público que usa la app [Renta Fija Argentina](https://renta-fija-argentina.pages.dev) (precios data912/BYMA, condiciones de emisión, índices BCRA, calificaciones).
- Conexión opcional con tu cuenta de IOL, **solo lectura**. Tu usuario y contraseña se guardan solo en las propiedades de tu usuario de Google, nunca en celdas, ni en el código, ni en logs.
- "sin dato" significa que el valor no se puede verificar. La planilla no inventa valores.

**Planilla de ejemplo, lista para copiar:** [abrir en Google Sheets (solo lectura)](https://docs.google.com/spreadsheets/d/1ne3P6tjLG8upYtM_sl-2lpD7fpg0iDIQ-3OVP_VZWSA/edit). Ya trae el script pegado: en **Archivo > Hacer una copia** se copia con su menú "Datos en vivo" y cada persona lo autoriza en su propia cuenta. Si preferís armarla desde cero, seguí la instalación de abajo.

Video tutorial: [`tutorial-planilla-renta-fija.mp4`](tutorial-planilla-renta-fija.mp4)

## Instalación en una planilla nueva

### 1. Abrí Extensiones > Apps Script

En tu Google Sheets, menú **Extensiones** y después **Apps Script**.

![Extensiones > Apps Script](img/01-extensiones-apps-script.png)

### 2. Pegá el script y guardá

Se abre el editor. Borrá el contenido de `Código.gs`, pegá todo el contenido de [`RentaFijaArgentina.gs`](RentaFijaArgentina.gs) y guardá (Ctrl+S o Cmd+S).

![Editor de Apps Script con el script pegado](img/02-editor-pegar-script.png)

### 3. Recargá la planilla y autorizá

Volvé a la planilla y recargala. Aparece el menú **Datos en vivo**. Elegí **1. Probar conexión**. La primera vez Google pide autorización: revisá los permisos y aceptá. Después de eso las fórmulas funcionan.

![Menú Datos en vivo](img/03-menu-datos-en-vivo.png)

Desde ese mismo menú podés crear las pestañas **Mi consulta** y **Ayuda**, actualizar a mano o activar la actualización automática (cada 10 minutos, lunes a viernes, 10 a 18 h de Argentina).

## Qué vas a ver

**Mi cartera**: tus posiciones valuadas con precio, TIR, paridad y duration.

![Mi cartera](img/04-mi-cartera.png)

**Mi consulta**: escribís un ticker (por ejemplo `AL30`) y se completan solas las columnas.

![Mi consulta](img/05-mi-consulta.png)

**Flujo de consulta**: los cobros (fecha, pago total, renta, amortización) de todos los tickers de "Mi consulta", apilados, con el VN que alcanza con tu capital y el cobro estimado. Hay dos celdas amarillas de capital (pesos y dólares); cada título usa la de la moneda en que cotiza, según el campo `monedaCotizacion` del servicio (sin mapeo por ticker).

![Flujo de consulta](img/08-flujo-de-consulta.png)

**Cobros por mes**: mes a mes cuánto cobrás con ese capital, una columna por ticker y totales separados por moneda de cobro.

![Cobros por mes](img/09-cobros-por-mes.png)

**Comparador**: todo el universo, con filtros por columna y la hora de la última actualización.

![Comparador](img/06-comparador.png)

**Ayuda**: todas las funciones con un ejemplo.

![Ayuda](img/07-ayuda.png)

## Datos en vivo, sin usuario ni contraseña

Cotizaciones, TIR y paridad vienen en vivo del panel BYMA vía data912 (a través del servicio de la app, con caché de unos minutos), sin conectar IOL. Conectar IOL es opcional. No hay ningún precio escrito en el código: lo único fijo son las dos celdas de capital de ejemplo (1.000.000 $ y 1.000 u$s), que podés editar. "Mi consulta" suma una columna "Fuente y hora de los datos" por ticker. Cuando un dato no existe, la celda dice "sin dato".

## Cobros separados por moneda

"Flujo de consulta" y "Cobros por mes" separan solos, en la misma tabla, los títulos por moneda de cotización (en cuál se compra) y moneda de pago (en cuál se cobra): un bloque por combinación, con fila de título y una línea en blanco entre bloques. Un bono que cotiza en pesos y paga en dólares (AL30) va aparte del que cotiza y paga en dólares (AL30D). La moneda de pago sale del campo oficial `monedaPago` del servicio; si no existe dice "sin dato" y no se infiere. Los que se denominan en dólares pero pagan en pesos (BOPREAL) llevan una nota.

## Columnas a tu gusto, cauciones y efectivo

- **Mi consulta**: cada celda se calcula por nombre de campo, no por posición. Podés ocultar o borrar columnas sin romper las demás. Menú Datos en vivo > "Mi consulta: elegir columnas visibles" (casillas, oculta sin borrar) y "restaurar columnas borradas" (las vuelve a agregar al final). Hasta 30 tickers.
- **Cauciones y efectivo**: pestaña con el efectivo que cargues (tasa 0, sin fuente) y las cauciones del panel IOL (TNA, plazo, TIR efectiva, cobro único al vencimiento). Las cauciones requieren conectar IOL y están sin probar en vivo hasta conectarlo: sin sesión dicen "sin dato".

## Fórmulas

```
=PRECIO("AL30")  =TIR("AL30")  =TEM("AL30")  =TNA("AL30")  =CY("AL30")  =PARIDAD("AL30")
=DURACION("AL30")  =DURMAC("AL30")  =RATING("AL30")  =VENCIMIENTO("AL30")  =PROXIMOPAGO("AL30")
=BONO("AL30";"tir")  =BONO_FILA(A2)  =BONO_FILA(A2;"precio,tir,rating")
=FLUJO("AL30")  =FLUJOS_CONSULTA('Mi consulta'!A2:A60;1000000;1000)  =COBROS_MENSUALES('Mi consulta'!A2:A60;1000000;1000)  =TIR_DESDE_PRECIO("AL30";84000)  =PRECIO_PARA_TIR("AL30";0,18)
=VALOR_CARTERA(A2:A10;B2:B10)  =LISTA("grupo:ONs")  =RFA_API("AL30")  =RFA_META()
=IOL_COTIZACION("AL30")  =IOL_CARTERA()  =IOL_SALDO()   (requieren conectar IOL)
```

Las tasas se devuelven como fracción: ponele formato de celda "Porcentaje". Si tu Sheets usa coma decimal y separador `;` en las fórmulas, usá los ejemplos tal cual. Si usa punto decimal, cambiá `;` por `,`.

## Conectar IOL (opcional)

Menú **Datos en vivo > Conectar IOL**. El acceso es de solo lectura y el script llama directo a la API de IOL. La API de IOL no separa los FCI de la renta fija, así que los FCI aparecen en un bloque aparte.

## Aviso

Contenido educativo. No constituye recomendación de inversión. Cintia Boos, Agente Productora, CNV Mat. N° 2192.
