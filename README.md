# BridgeAI

Chat de escritorio, con una estructura parecida a la de Claude, que envía tus mensajes a los modelos gratuitos que tengas configurados en [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi).

- **Conversaciones compartidas con el Playground** de FreeLLMAPI: lo que escribes en uno aparece en el otro.
- **Respuestas en directo** (streaming), con markdown, tablas y bloques de código con botón de copiar.
- **Selector de modelo**: `auto`, `auto:fast`, `auto:coding`, tus cadenas de respaldo y cualquier modelo conectado.
- **Instrucciones fijas** (system prompt) que se aplican a todos los chats.
- **Imágenes**: adjuntar, pegar (Ctrl+V) o arrastrar. Se reducen a 1600 px antes de enviarlas.
- **Archivos de tu ordenador**: el modelo puede listar, leer, buscar, crear, editar, mover y enviar a la Papelera archivos, solo dentro de las carpetas que autorices (ver abajo).
- Renombrar, borrar y buscar chats, volver a generar respuestas, detener una respuesta a medias.
- Se abre en su propia ventana, sin barra de direcciones.

Sin dependencias: solo Node.js y HTML, CSS y JavaScript sin frameworks.

## Cómo funciona

```
Ventana BridgeAI  ──►  server.mjs (127.0.0.1:3010)  ──►  FreeLLMAPI (127.0.0.1:3001)  ──►  Groq, Gemini, OpenRouter…
```

`server.mjs` sirve la interfaz (`public/`) y reenvía `/api/*` y `/v1/*` a FreeLLMAPI. Así el navegador habla con un único origen, sin problemas de CORS.

Para iniciar sesión se usan el email y la contraseña del panel de FreeLLMAPI. Con esa sesión, la app lee tu clave unificada y tus conversaciones. Ni la sesión ni la clave salen de tu ordenador, y no hay ninguna guardada en este repositorio.

## Archivos y carpetas

En **Instrucciones y ajustes → Carpetas con acceso** (o con el icono de carpeta junto al clip) pegas las rutas que BridgeAI puede usar. Tiene acceso a todo lo que haya dentro, a cualquier profundidad, y a nada fuera de ellas. Al principio no hay ninguna.

| Herramienta | Qué hace | ¿Pide permiso? |
|---|---|---|
| `list_directory` | Lista una carpeta (opcionalmente con subcarpetas) | No |
| `read_file` | Lee archivos de texto (.md, .txt, .csv, código…) por tramos de 2000 líneas | No |
| `search_files` | Busca por nombre (`*.md`) o por texto contenido | No |
| `write_file` | Crea o sobrescribe un archivo | **Sí**, con vista previa de los cambios |
| `edit_file` | Sustituye un fragmento exacto de un archivo | **Sí**, con vista previa de los cambios |
| `create_folder` | Crea una carpeta | **Sí** |
| `move_path` | Mueve o renombra | **Sí** |
| `delete_path` | Envía a la Papelera de reciclaje (nunca borra de forma definitiva) | **Sí** |

Protecciones:

- Toda ruta se resuelve, siguiendo también enlaces simbólicos y uniones (junctions), y se rechaza si cae fuera de las carpetas autorizadas.
- No se puede borrar ni mover una carpeta autorizada completa.
- `/bridge/*` solo responde a la propia ventana de BridgeAI con una sesión válida de FreeLLMAPI. Comprueba `Host`, `Origin` y `Sec-Fetch-Site` para bloquear otras webs abiertas en el navegador y el DNS rebinding.
- Las rutas de Windows que los modelos mandan sin escapar (`"C:\Users\..."`) se reparan antes de usarlas.
- Si el modelo falla 3 rondas seguidas con las herramientas, BridgeAI se detiene. El máximo absoluto es de 25 rondas por respuesta.

> **Privacidad:** lo que el modelo lee se envía al proveedor gratuito que responda (Groq, Google, OpenRouter…). No autorices carpetas con información privada.

Las carpetas autorizadas se guardan en `data/config.json`, que no se sube al repositorio. El historial de herramientas de cada chat se guarda en la propia ventana (el Playground de FreeLLMAPI solo ve el texto de las respuestas).

## Requisitos

- Windows con Edge o Chrome (la ventana tipo app usa su modo `--app`).
- [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) instalado en `%USERPROFILE%\freellmapi`, con el servidor compilado (`npm run build -w server`) y una cuenta creada en su panel.
- Node.js 22 (FreeLLMAPI no admite Node 25 o superior). `launch.ps1` espera un Node portátil en `%USERPROFILE%\.node22\node-v22.23.5-win-x64`. Si lo tienes en otro sitio, cambia `$NodeDir`.

## Uso

Doble clic en el acceso directo **BridgeAI** del escritorio, o:

```powershell
powershell -ExecutionPolicy Bypass -File launch.ps1
```

El lanzador arranca FreeLLMAPI y el servidor del chat en segundo plano si no están ya en marcha, y abre la ventana. Los registros quedan en `logs/`.

Para pararlo todo:

```powershell
powershell -ExecutionPolicy Bypass -File stop.ps1
```

### Atajos

| Atajo | Acción |
|---|---|
| Enter | Enviar |
| Shift+Enter | Nueva línea |
| Ctrl+Shift+O | Nuevo chat |
| Esc | Cerrar menús |

## Variables de entorno

| Variable | Por defecto | Uso |
|---|---|---|
| `FREECHAT_PORT` | `3010` | Puerto del chat |
| `FREELLMAPI_URL` | `http://127.0.0.1:3001` | Dirección de FreeLLMAPI |
