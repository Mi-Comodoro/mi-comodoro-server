## Qué cambia y por qué
<!-- Un tema. 2-3 líneas. Sin rutas internas, IP, datos personales ni detalles de vulnerabilidades. -->

## Cómo se probó
<!-- Lint, tipos, build, pruebas, y qué NO se probó (por ejemplo, en navegador). -->

## Qué debe reprobar Quique
<!-- Casos concretos y resultado esperado. -->

## Riesgos y cómo revertir
<!-- Qué podría romperse y cómo volver atrás. -->

## Requiere
<!-- Solo si hay dependencias de despliegue: variable de entorno, migración, orden servidor/dashboard, reinicio. Si no, borrar esta sección. -->

## Textos de cara al usuario
<!-- Si hay texto nuevo o cambiado: aprobado por Hugo (y por Lex si es legal). Si no hay, escribir «Sin textos nuevos». -->

## Lista de verificación
- [ ] Un solo tema; hasta ~400 líneas y 15 archivos, o explicado arriba
- [ ] Sin secretos, `.env`, archivos generados, rutas internas, IP ni datos personales
- [ ] Sin formato masivo ni cambios ajenos mezclados con la lógica
- [ ] Título `tipo(área): qué cambia` (máx. 70 caracteres)
- [ ] CI en verde
