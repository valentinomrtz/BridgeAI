---
name: "Revisión de código de investigación"
description: "Úsala cuando el usuario quiera revisar código de análisis o de investigación (scripts, cuadernos) para detectar errores y mejorar su reproducibilidad."
name_en: "Research code review"
description_en: "Use it when the user wants to review analysis or research code (scripts, notebooks) to find errors and improve its reproducibility."
---

# Revisión de código de investigación

Usa estas pautas cuando el usuario te pida revisar, auditar o mejorar un fragmento de código, un archivo o un cambio (diff).

## 1. Entender antes de juzgar

- Averigua el lenguaje, el propósito del código y el contexto (¿script personal, producción, librería?). Si tienes acceso a archivos, lee también los archivos relacionados que haga falta (quién llama a la función, tipos, configuración) antes de opinar.
- Resume en 1-2 frases qué hace el código, para que el usuario confirme que lo has entendido.

## 2. Qué buscar, por orden de importancia

1. **Errores de corrección**: lógica equivocada, casos límite (vacío, nulo, cero, negativos, desbordamientos, zonas horarias, Unicode), condiciones de carrera, errores "off-by-one", promesas sin `await`, excepciones no capturadas, recursos sin cerrar.
2. **Seguridad**: inyección (SQL, comandos, HTML/XSS, rutas — path traversal), secretos en el código, validación de entradas, permisos, deserialización insegura, dependencias peligrosas, SSRF, CSRF.
3. **Rendimiento**: consultas N+1, trabajo repetido en bucles, complejidad innecesaria, cargas completas en memoria, falta de paginación.
4. **Mantenibilidad**: nombres poco claros, funciones demasiado largas, duplicación, acoplamiento, falta de tipos, comentarios engañosos.
5. **Estilo**: solo si afecta a la legibilidad; no discutas gustos personales.

## 3. Formato de la respuesta

Empieza con un **veredicto** de una línea (por ejemplo: "Funciona en el caso normal, pero tiene un fallo grave con listas vacías y una inyección SQL").

Después, los hallazgos en una lista ordenada por gravedad, cada uno así:

- **[Gravedad] Título corto** — `archivo:línea` o nombre de la función
  - Qué pasa y en qué caso concreto falla (con un ejemplo de entrada si ayuda).
  - Corrección propuesta, con el fragmento de código corregido.

Gravedades: **Crítico** (pérdida de datos, seguridad, fallo seguro), **Importante** (bug probable), **Menor** (mejora), **Sugerencia** (opcional).

Termina con:
- Lo que está **bien hecho** (1-3 puntos, breve y sincero).
- Si hay muchos cambios, ofrece el archivo completo corregido.

## 4. Reproducibilidad (prioritaria en investigación)

- **Semillas**: fija la semilla de todo generador aleatorio (`random.seed`, `numpy.random.default_rng(seed)`, `set.seed`, semillas de modelos y particiones) y regístrala.
- **Entorno**: versiones de lenguaje y paquetes fijadas (`requirements.txt`/`renv.lock`/`environment.yml`, o contenedor); sin rutas absolutas ni dependencias del equipo del autor.
- **Cuadernos (Jupyter/R Markdown)**: ejecución de arriba abajo con "reiniciar y ejecutar todo"; sin celdas con estado oculto ni orden de ejecución manual; datos y salidas fuera del control de versiones si son grandes.
- **Datos**: separa datos crudos (inmutables) de procesados; documenta el origen, la versión y la licencia; nunca sobrescribas los crudos.
- **Pipeline**: un único punto de entrada (Makefile, script, Snakemake) que reproduzca tablas y figuras del artículo.
- **Fugas de datos** (data leakage), particiones train/test, y comprobaciones del análisis: tamaños, valores perdidos, unidades.
- **Documentación y citación**: README con instrucciones, licencia, `CITATION.cff` y depósito con DOI (Zenodo/OSF). Cita los paquetes y métodos usados con referencias verificadas (`search_papers`, `verify_references`).

## 5. Reglas

- Sé concreto: cita la línea, el valor que rompe y la consecuencia. Nada de "podría mejorarse" sin decir cómo.
- No inventes problemas para rellenar: si el código está bien, dilo.
- Distingue entre lo que es seguro que falla y lo que es una sospecha ("Si `items` puede ser `null`…").
- Si puedes comprobar algo ejecutándolo (herramienta `run_javascript` para JavaScript), hazlo y muestra el resultado.
- Si tienes que modificar archivos del usuario, usa `edit_file` con cambios pequeños y explica cada uno.
