# Catálogo local de investigación

`content/source/ghosts.json` es la fuente única para fantasmas y evidencias.
La aplicación lo consume directamente en modo offline y conserva los campos
originales, incluido el marcado HTML de las entradas de wiki.

El archivo contiene 30 fantasmas y siete evidencias. Las imágenes y sonidos
referenciados por sus campos fueron descargados en `assets/ghosts/`.
`assets/ghosts/remote-asset-map.json` registra cada URL original, sus usos,
ruta local, MIME, tamaño y checksum.

`content/source/maps.json` es la fuente única de mapas. Conserva los 25
registros de v2 y solo sustituye `file_url` por rutas relativas a `assets/maps/`.
Las mecánicas, fixtures y capturas de referencia ya no forman parte del
catálogo de producción.

`content/source/wiki.json` es la fuente única de guías y textos de referencia.
Su diccionario plano se carga completo, sin normalizar claves ni valores. La
interfaz agrupa las entradas bajo sus títulos y las muestra dentro de los
paneles existentes de evidencias, fantasmas, mapas y controles.
