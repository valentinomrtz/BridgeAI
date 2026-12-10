<div align="center">

<img src="public/icon.svg" alt="BridgeAI" width="110" height="110">

# BridgeAI

### Tu asistente de investigación académica, en tu propio ordenador y con modelos de IA gratuitos

Busca literatura científica real, **verifica cada referencia** y deja constancia de cómo usaste la IA.
Sin nube propia, sin suscripciones.

[![CI](https://github.com/valentinomrtz/BridgeAI/actions/workflows/ci.yml/badge.svg)](https://github.com/valentinomrtz/BridgeAI/actions/workflows/ci.yml)
![Plataforma](https://img.shields.io/badge/plataforma-Windows-0078D6?logo=windows&logoColor=white)
![Node 22](https://img.shields.io/badge/Node-22-339933?logo=nodedotjs&logoColor=white)
![Modelos gratuitos](https://img.shields.io/badge/modelos-gratuitos-brightgreen)
![Español e inglés](https://img.shields.io/badge/interfaz-ES%20%7C%20EN-blueviolet)

[**Instalar**](#-instalación-en-3-pasos) ·
[**Primeros pasos**](#-primeros-pasos) ·
[**Funciones**](#-qué-puede-hacer) ·
[**Cómo funciona**](#-cómo-funciona-por-dentro) ·
[**Guía en PDF**](docs/guia/guia-bridgeai.pdf)

<br>

<img src="docs/img/demo.gif" alt="Demostración de BridgeAI: búsqueda de artículos y verificación automática de referencias" width="860">

<sub>Una respuesta con referencias: una verificada, una retractada y otra inventada, detectadas solas.</sub>

</div>

---

## ✨ ¿Por qué BridgeAI?

**El mayor riesgo de usar modelos gratuitos en investigación son las referencias inventadas:** varios estudios miden entre un 12 % y un 90 % de citas falsas según el modelo, y los modelos pequeños están entre los peores. BridgeAI lo combate así:

- 🔎 **Busca en bases científicas reales** y solo cita lo que ha encontrado con esas herramientas.
- ✅ **Verifica cada referencia** contra Crossref y OpenAlex: verificada, datos distintos, no encontrada o retractada.
- 🤖 **Lo hace solo:** al acabar cada respuesta comprueba las referencias, aunque el modelo no haya usado la herramienta.
- 🧾 **Deja registro** de qué modelo respondió, qué fuentes consultó y qué código ejecutó, para poder declarar el uso de IA.

> Verificar no sustituye a leer el artículo: el responsable del contenido eres tú.

<div align="center">
<img src="docs/img/chat.png" alt="Chat con referencias verificadas, retractadas y no encontradas" width="860">
</div>

---

## 🚀 Instalación en 3 pasos

1. **Descarga** el [ZIP de BridgeAI](https://github.com/valentinomrtz/BridgeAI/archive/refs/heads/main.zip) y descomprímelo en cualquier carpeta.
2. **Doble clic** en `Instalar BridgeAI.cmd`.
3. **Crea tu cuenta** en el panel de FreeLLMAPI que se abre y añade una clave gratuita (ver [Primeros pasos](#-primeros-pasos)).

El instalador lo hace todo solo y se puede ejecutar otra vez sin problema: solo hace lo que falte y nunca borra tus datos.

- Descarga **Node.js 22** portátil en `%USERPROFILE%\.node22`, comprobando su suma SHA-256. No instala nada en el sistema.
- Copia **BridgeAI** en `%USERPROFILE%\BridgeAI` e instala sus dependencias.
- Descarga **FreeLLMAPI** en `%USERPROFILE%\freellmapi`, lo compila y crea su `.env` con una clave de cifrado nueva.
- Crea los accesos directos **BridgeAI** en el escritorio y en el menú Inicio, arranca la app y abre el panel de FreeLLMAPI (`http://localhost:3001`).

Usa git si lo tienes; si no, descarga los ZIP.

<details>
<summary><b>Instalación manual</b></summary>

1. Descomprime Node.js 22 portátil (zip x64 de [nodejs.org](https://nodejs.org/)) en `%USERPROFILE%\.node22\`, de modo que quede `%USERPROFILE%\.node22\node-v22.x.y-win-x64\node.exe`. No uses Node 25 o superior: FreeLLMAPI no lo admite.
2. Clona [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) en `%USERPROFILE%\freellmapi` y, dentro, ejecuta `npm install` y `npm run build`. Crea su `.env` con `ENCRYPTION_KEY=` (64 caracteres hexadecimales) y `PORT=3001`.
3. Clona o descarga BridgeAI y ejecuta `powershell -ExecutionPolicy Bypass -File launch.ps1`.

**Requisitos:** Windows con Chrome (recomendado) o Edge. La ventana de BridgeAI se abre sin barra de direcciones (modo aplicación).

</details>

---

## 🧭 Primeros pasos

1. **Cuenta en FreeLLMAPI.** En el panel que se abre (`http://localhost:3001`) crea tu cuenta con un email y una contraseña. Todo queda en tu ordenador.
2. **Añade una clave gratuita.** En **Keys** pega la clave de al menos un proveedor gratuito (Groq, Google Gemini, OpenRouter…). Sin ninguna, no responderá ningún modelo.
3. **Añade modelos.** Activa los modelos de ese proveedor para que FreeLLMAPI pueda usarlos y encadenarlos como respaldo.
4. **Abre BridgeAI** con el acceso directo del escritorio y entra con el **mismo email y contraseña** del panel.
5. En **Instrucciones y ajustes → Apariencia** elige idioma y tema. Escribe abajo y pulsa **Enter** (**Shift+Enter** añade una línea).

El selector de modelo está en **Automático**: FreeLLMAPI elige uno disponible y, si falla o se queda sin cuota, pasa al siguiente. También puedes fijar uno, o usar `auto:fast` y `auto:coding`. Arriba a la derecha ves el modelo en uso y cuánto llevas gastado hoy.

Para arrancar o parar todo a mano: `launch.ps1` y `stop.ps1` (registros en `logs/`).

La [guía en PDF](docs/guia/guia-bridgeai.pdf) lo explica con capturas, paso a paso.

---

## 🧠 Qué puede hacer

### 🔬 Búsqueda científica y referencias verificadas

`search_papers` y `get_paper` consultan solo APIs públicas y gratuitas:

| Fuente | Para qué |
|---|---|
| **OpenAlex** | Fuente principal, todas las disciplinas (clave opcional en Ajustes) |
| **PubMed** y **Europe PMC** | Biomedicina, consultadas automáticamente cuando la búsqueda lo es |
| **arXiv** | Preprints de física, informática, matemáticas… |
| **Crossref** y **DataCite** | Metadatos oficiales de DOI, incluidos datos y software |
| **DOAJ** | Revistas de acceso abierto (`check_journal`: señal orientativa, no veredicto de calidad) |
| **Semantic Scholar** y **CORE** | Cobertura adicional y textos en abierto |

`verify_references` comprueba hasta 25 referencias. Con DOI compara directamente; sin DOI busca por título y compara año y primer autor:

| Estado | Significado |
|---|---|
| ✅ **verificada** | Existe y sus datos coinciden |
| ⚠️ **datos distintos** | Existe, pero título, año o primer autor no coinciden: revisa la cita |
| ❌ **no encontrada** | No aparece en las bases consultadas: probablemente inventada o mal escrita |
| 🚫 **retractada** | El trabajo ha sido retirado (datos de Retraction Watch) |

Si no se pudo comprobar (❔) se indica así; nunca se marca como válida. La comprobación automática se puede desactivar en *Ajustes → Fuentes académicas*.

**Citas:** APA 7, Vancouver, IEEE, Chicago (autor-fecha) e ISO 690, más exportación **BibTeX** y **RIS** con los metadatos oficiales (no de memoria). `verify_quote` comprueba que una cita literal aparece de verdad en el documento leído.

### 📚 Biblioteca, Zotero y grafo de citas

Guarda cada artículo encontrado en tu **biblioteca de referencias** (con etiquetas y exportación), lee tu **Zotero local** y explora el **grafo de citas** de un trabajo. Todo en tu equipo, en `data/`.

### ⬇️ Descargar PDFs a Documentos\BridgeAI

Cada artículo con DOI (en las tarjetas de búsqueda, verificación y en la biblioteca) tiene un botón **⬇ Descargar PDF**:

1. BridgeAI busca una versión **en acceso abierto** (OpenAlex, Unpaywall si pones tu email, arXiv y repositorios) y la guarda en **`Documentos\BridgeAI\AAAA_MM_DD\`**: una carpeta por día (se crea la primera vez que descargas algo ese día), con nombres tipo `Apellido 2021 - Título.pdf`. Si ya lo habías descargado, no lo duplica. **📂 Mostrar en la carpeta** lo abre en el Explorador.
2. Si no hay versión en abierto (o la editorial bloquea descargas automáticas), te avisa y ofrece **🔓 Abrir en Sci-Hub** (`www.sci-hub.box/<DOI>`) en tu navegador. Sci-Hub pide verificar que eres humano en cada consulta, por eso no se consulta de forma automática: si el PDF aparece, lo descargas y pulsas **📥 Importar desde Descargas**, que mueve a la carpeta del día el PDF más reciente de tu carpeta Descargas (últimos 30 min) con el nombre correcto. Si Sci-Hub no lo encuentra, ese documento no está allí.

> El uso de Sci-Hub puede vulnerar los derechos de autor según tu país e institución; es decisión y responsabilidad tuya.

### 🧪 Modo Investigación

Una revisión sistemática asistida, paso a paso y supervisable:

1. Propone un **plan de búsqueda editable** (consultas, años, tipos de estudio, criterios).
2. **Criba** los registros con recuentos tipo PRISMA.
3. Genera una **tabla de evidencias** y un **informe verificado** que solo cita estudios comprobados.
4. Entrega el **diagrama de flujo PRISMA 2020** y la tabla en **CSV**.
5. Opcional: **verificación cruzada con un segundo modelo**, que señala discrepancias.

<table>
<tr>
<td width="50%"><img src="docs/img/research-plan.png" alt="Plan de búsqueda editable"><br><sub>El plan de búsqueda, antes de buscar</sub></td>
<td width="50%"><img src="docs/img/research-prisma.png" alt="Diagrama PRISMA 2020 y tabla de evidencias"><br><sub>Tabla de evidencias y diagrama PRISMA 2020</sub></td>
</tr>
</table>

### 📄 Tus propios documentos

Adjunta **PDF, DOCX, TXT, MD o CSV** y pregunta sobre ellos. Las respuestas llevan **número de página** y, al pulsarlo, se abre el PDF en un **visor lateral** justo en esa página. Los PDF escaneados (solo imagen) no se pueden leer.

<p align="center"><img src="docs/img/documentos.png" alt="PDF adjunto abierto en la página citada" width="85%"></p>

### 🔒 Privacidad y confidencialidad

- **Modo confidencial:** solo modelos de confianza que tú marcas, sin internet ni memoria, y confirmación antes de enviar archivos.
- **Tabla de políticas de datos** de los proveedores, con fecha de comprobación y enlace a sus condiciones.
- **Aviso de revisión por pares:** si un documento parece un manuscrito en revisión, bloquea el envío salvo confirmación (norma ICMJE).
- **Detector de datos personales** (DNI/NIE, emails, teléfonos, historia clínica…) con **seudonimización** antes de enviar.

<table>
<tr>
<td width="50%"><img src="docs/img/datos-personales.png" alt="Detector de datos personales"><br><sub>Seudonimiza antes de que los datos salgan de tu PC</sub></td>
<td width="50%"><img src="docs/img/privacidad.png" alt="Ajustes de privacidad y políticas de proveedores"><br><sub>Privacidad y políticas de cada proveedor</sub></td>
</tr>
</table>

### 🧾 Transparencia: registro, exportación y declaración de IA

- **Registro de procedencia** por mensaje: modelo real, consultas a fuentes (con hora y DOI o URL) y código ejecutado, descargable en JSON.
- **Exportar** el chat a **Markdown, Word o LaTeX**, con sección de fuentes consultadas y bibliografía en el estilo elegido.
- **Generador de declaración de uso de IA** (español o inglés) para artículos, TFG/TFM/tesis o trabajos de clase, y **cómo citar la IA** en APA 7 y MLA 9. Revísalo: la responsabilidad es tuya.

<div align="center">
<img src="docs/img/declaracion.png" alt="Generador de declaración de uso de IA" width="640">
</div>

### 🧮 Fórmulas, LaTeX y estilo

- **Fórmulas** con KaTeX y **mhchem** (`\ce{2H2 + O2 -> 2H2O}`), sin conexión.
- **Documentos LaTeX → PDF**, como en Claude: un bloque ```latex en la respuesta aparece como tarjeta «Documento LaTeX»; **Ver PDF** lo compila y lo abre en el panel lateral (pestañas *Vista previa / Código*, descarga de PDF y `.tex`). Si hay errores, los lista por línea y ofrece pedir al modelo que los corrija. La exportación del chat a LaTeX también se puede **compilar a PDF** con bibliografía.
  Usa [Tectonic](https://tectonic-typesetting.github.io/), que no viene incluido: se descarga solo tras confirmarlo (~20 MB, versión oficial con SHA-256 verificado) y compila en modo restringido. La primera vez que se usa cada paquete LaTeX hace falta internet; después queda en caché.
- **Revisión de estilo** con LanguageTool (opcional: viaja texto a su servicio solo si lo activas).

### 🛠️ Y además

- 🌐 **Internet:** busca en la web y lee páginas y PDF online, citando fuentes (con protección SSRF: nunca se conecta a direcciones locales o privadas).
- 📁 **Carpetas con acceso:** lee, busca, crea, edita, mueve y envía a la Papelera, solo en las carpetas que autorices y con vista previa de los cambios.
- 🎓 **13 habilidades**: revisión bibliográfica, PRISMA, tabla de evidencias, comprobar una afirmación, análisis estadístico, metodología, redacción científica, respuesta a revisores, traducción académica, análisis de datos, artefactos, revisión de código y tutor. Puedes crear las tuyas.
- 🧠 **Memoria** entre conversaciones, visible y borrable, con filtro de secretos.
- 💻 **Ejecución de JavaScript** aislada (Web Worker, sin red, 10 s máximo).
- 🖼️ **Artefactos HTML/SVG/Markdown** en un panel lateral, con **Chart.js** para gráficos.
- ✍️ Estilos de respuesta, editar mensajes, regenerar, imágenes adjuntas, **títulos de chat sintetizados**.
- 🐞 **Botón de informe de errores** y **actualizaciones con un clic** desde GitHub.
- 🌍 Interfaz en **español o inglés**.

### 🎨 Siete temas con nombre de comida

Blueberry, Matcha Raspberry, Peach Tart, Berries & Cream, Raspberry Licorice, Lime Wasabi y Figs & Honey, claros y oscuros. El predeterminado es Blueberry.

<div align="center">
<img src="docs/img/temas.png" alt="Galería de los siete temas de color" width="860">
</div>

---

## ⚙️ Cómo funciona por dentro

```mermaid
flowchart LR
    subgraph PC["Tu ordenador"]
        B["Ventana BridgeAI<br/>(Chrome --app)"]
        S["Servidor BridgeAI<br/>127.0.0.1:3010<br/>herramientas · documentos<br/>biblioteca · actualizador"]
        F["FreeLLMAPI<br/>127.0.0.1:3001"]
        Z[("Zotero local")]
        D[("data/<br/>memoria · habilidades<br/>biblioteca")]
    end
    subgraph NUBE["Internet"]
        P["Proveedores gratuitos<br/>Groq · Gemini · OpenRouter…"]
        A["APIs académicas (lista permitida)<br/>OpenAlex · PubMed · Europe PMC · arXiv<br/>Crossref · DataCite · DOAJ<br/>Semantic Scholar · CORE"]
    end
    B <--> S
    S <--> F
    F <--> P
    S -->|búsqueda y verificación| A
    S --- Z
    S --- D
```

El servidor (`server.mjs`) sirve la interfaz (`public/`) y reenvía `/api/*` y `/v1/*` a FreeLLMAPI, así el navegador habla con un único origen. Las rutas locales `/bridge/*` (carpetas, herramientas, habilidades, memoria, biblioteca…) las atiende el propio servidor y solo responden a la ventana de BridgeAI con una sesión válida de FreeLLMAPI (se comprueban `Host`, `Origin` y `Sec-Fetch-Site` contra otras webs y DNS rebinding). Las herramientas que usa el modelo pasan por `POST /bridge/tool`.

Para iniciar sesión se usan el email y la contraseña del panel de FreeLLMAPI; con esa sesión la app lee tu clave unificada y tus conversaciones (compartidas con el Playground de FreeLLMAPI). Ni la sesión ni la clave salen de tu ordenador, y no hay ninguna guardada en este repositorio. Casi sin dependencias: Node.js, HTML, CSS y JavaScript sin frameworks.

**Protecciones de las herramientas**

- Toda ruta de archivo se resuelve (siguiendo enlaces simbólicos y uniones) y se rechaza si cae fuera de las carpetas autorizadas; no se puede borrar ni mover una carpeta autorizada completa.
- Borrar envía a la Papelera de reciclaje, nunca elimina de forma definitiva. Crear, editar, mover y borrar piden permiso.
- Si el modelo falla 3 rondas seguidas con las herramientas, BridgeAI se detiene; el máximo son 25 rondas por respuesta.
- La vista previa de artefactos va en un iframe `sandbox="allow-scripts"` sin `allow-same-origin`: no puede leer nada de BridgeAI.

<details>
<summary><b>Variables de entorno y atajos</b></summary>

| Variable | Por defecto | Uso |
|---|---|---|
| `FREECHAT_PORT` | `3010` | Puerto del chat |
| `FREELLMAPI_URL` | `http://127.0.0.1:3001` | Dirección de FreeLLMAPI |
| `BRIDGEAI_REPO` | `valentinomrtz/BridgeAI` | Repositorio del que se actualiza |
| `BRIDGEAI_BRANCH` | `main` | Rama para las instalaciones desde ZIP |

| Atajo | Acción |
|---|---|
| Enter | Enviar |
| Shift+Enter | Nueva línea |
| Ctrl+Shift+O | Nuevo chat |
| Esc | Cerrar menús |

</details>

---

## 🛡️ Privacidad: qué sale de tu PC

| Qué | A dónde | Cuándo |
|---|---|---|
| Tus mensajes y lo que el modelo lee (archivos, memoria, páginas) | Al **proveedor gratuito** que responda (Groq, Google, OpenRouter…) | Siempre que escribes. Sus condiciones cambian: consúltalas antes de usar datos sensibles |
| Consultas de búsqueda y DOI | Solo a las APIs académicas de la lista | Con Internet activado |
| Tu email opcional | Crossref, OpenAlex y PubMed | Solo si lo escribes en *Ajustes → Fuentes académicas* |
| Texto a revisar | LanguageTool | Solo si activas esa función |
| URL del PDF en acceso abierto | El repositorio o revista que lo aloja | Solo al pulsar **⬇ Descargar PDF** |
| Consulta de versiones | GitHub | Al entrar, como mucho cada 6 horas |

Todo lo demás (memoria, habilidades, biblioteca, carpetas autorizadas, registros) queda en `data/` de tu equipo, fuera del repositorio. **No autorices carpetas con información privada**, no pegues contraseñas y no subas manuscritos en revisión por pares: usa el [modo confidencial](#-privacidad-y-confidencialidad) cuando proceda.

---

## 🔄 Actualizar

Al entrar, BridgeAI comprueba si hay versión nueva en GitHub. Si la hay, verás un aviso: en **Ajustes → Actualizaciones** están los cambios y el botón de instalar.

| Cómo lo instalaste | Qué hace el botón |
|---|---|
| `git clone` | `git fetch` y `git merge --ff-only`. Si tienes cambios propios, te avisa y no toca nada |
| ZIP | Descarga el ZIP de `main` y sustituye los archivos del programa |

Nunca toca `data/`, `logs/` ni `node_modules/`. Tus chats están en FreeLLMAPI, así que tampoco les afecta.

---

## 🩺 Solución de problemas

<details>
<summary><b>Ver los problemas más comunes</b></summary>

| Problema | Solución |
|---|---|
| «No encuentro Node 22» | Ejecuta `Instalar BridgeAI.cmd`, o comprueba que hay una carpeta `node-v22.*` en `%USERPROFILE%\.node22` |
| «FreeLLMAPI no ha arrancado» | Mira `logs/freellmapi.err.log`. Suele faltar compilar el servidor o usar una versión de Node equivocada |
| No responde ningún modelo, o error de cuota | Añade o revisa claves en el panel de FreeLLMAPI (Keys) y mira el consumo arriba a la derecha |
| Las búsquedas académicas no devuelven nada | Comprueba que **Internet** esté activado (*Ajustes → Internet*) |
| Una referencia real sale ❌ «no encontrada» | Revisa el DOI o el título. Algunas fuentes no indexan libros, actas o capítulos: búscala a mano |
| La sesión caduca | Vuelve a entrar con el email y la contraseña del panel |
| No encuentra un archivo | Comprueba que la carpeta está en *Carpetas con acceso* |
| Se queda algo colgado | Ejecuta `stop.ps1` y vuelve a abrir |
| La actualización dice que hay archivos modificados | Con git: deshaz tus cambios (`git checkout -- .`) o actualiza con `git pull` |
| Un modelo no usa bien las herramientas | Cambia a otro más capaz o usa `auto` |

Si nada de esto ayuda, usa el botón de **informe de errores** de la propia app.

</details>

---

## 🧑‍💻 Desarrollo

```bash
npm install        # dependencias (pdf.js)
npm test           # pruebas del servidor y las herramientas (node --test)
npm run test:ui    # pruebas de interfaz con Playwright
```

La integración continua ([`ci.yml`](.github/workflows/ci.yml)) ejecuta las pruebas y un trabajo que hace una **instalación real en Windows** con el instalador de un clic.

## 🗺️ Hoja de ruta

- 📱 Acceso desde iPhone y otros dispositivos (PWA), previsto.

## 🙏 Créditos

- [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) de tashfeenahmed, el proxy que hace posible usar modelos gratuitos.
- [KaTeX](https://katex.org/) y mhchem, para fórmulas.
- [pdf.js](https://mozilla.github.io/pdf.js/), para leer y mostrar PDF.
- [Chart.js](https://www.chartjs.org/), para los gráficos de los artefactos.
- [Tectonic](https://tectonic-typesetting.github.io/), para compilar LaTeX.
- Las APIs abiertas de OpenAlex, PubMed, Europe PMC, arXiv, Crossref, DataCite, DOAJ, Semantic Scholar y CORE.

<div align="center"><sub>Hecho para investigar con criterio. Los modelos gratuitos se equivocan: comprueba siempre lo importante.</sub></div>
