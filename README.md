
# Aula Inteligente — versión con biblioteca compartida y Gemini

## Requisitos
- Node.js 22 o posterior.
- Conexión a internet para instalar dependencias y consultar Gemini.
- Una clave de Gemini API de Google AI Studio.

## Ejecutar en tu computadora
1. Descomprime el proyecto.
2. Abre una terminal dentro de la carpeta `aula-inteligente`.
3. Ejecuta `npm install`.
4. Copia `.env.example` y renombra la copia a `.env`.
5. Abre `.env` y reemplaza `PEGA_AQUI_TU_API_KEY` por tu clave real de Gemini.
6. Ejecuta `npm start`.
7. Abre `http://localhost:3000` en el navegador. No abras `index.html` directamente con doble clic.

## Biblioteca compartida
Los PDF publicados por docentes y estudiantes se envían al servidor. Sus datos se guardan en `data/books.json`, las calificaciones en `data/grades.json` y los archivos en `uploads/`. Cualquier persona que entre a la misma instalación/URL puede consultar el catálogo y abrir los PDF.

Para que otros dispositivos puedan leer los mismos libros, debes alojar este proyecto en un servidor Node.js accesible por todos. El alojamiento debe conservar el contenido de `data/` y `uploads/` entre reinicios (disco persistente). Si el hosting borra archivos al reiniciar o redeplegar, usa almacenamiento persistente o una base de datos/almacenamiento externo antes de publicarlo para uso real.

## Seguimiento académico
El módulo permite que el perfil docente registre calificaciones del primer y segundo parcial por alumno y materia. Los datos se guardan en `data/grades.json`; el estudiante consulta únicamente los registros que coinciden con el nombre usado al entrar. Esta versión usa perfiles de demostración, por lo que NO debe utilizarse para calificaciones oficiales ni datos personales reales hasta integrar autenticación y permisos de servidor.

## Gemini
La clave permanece en el servidor (`.env`), no en el navegador. El asistente y el generador de exámenes usan `/api/gemini`. La disponibilidad real depende de que la clave sea válida, el modelo esté habilitado y exista cuota en Google AI Studio.

## Importante: acceso y privacidad
El inicio de sesión original del HTML se conserva como selector de perfil de demostración. Sus contraseñas están escritas en el código del navegador, por lo que NO es autenticación institucional ni protege de verdad los permisos. Tampoco debe publicarse con información personal o documentos privados. Para una escuela real hay que integrar autenticación individual y permisos de servidor (por ejemplo, Firebase Auth/Google Workspace) antes de dar por seguro el acceso.

El servidor de ejemplo limita la frecuencia de peticiones y valida PDFs, pero la biblioteca permite que los visitantes de la misma web lean y publiquen materiales. Úsala con libros y documentos que se puedan compartir legalmente.
