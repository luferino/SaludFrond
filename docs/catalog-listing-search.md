# Búsqueda en catálogos académicos

Los listados de asignaturas y grupos aceptan `q` para buscar por nombre. El término se recorta en los extremos, admite hasta 100 caracteres y se interpreta como texto literal (incluidos `%`, `_` y `\`). Omitirlo o enviarlo vacío muestra el listado sin filtro. Los valores repetidos, las claves estructuradas como `q[]` o `q.foo` y los términos que superen el límite se rechazan antes de consultar la API. La búsqueda usa `GET`; iniciar una nueva búsqueda no conserva el offset, mientras que los enlaces de paginación conservan `q` y `career_id`. Los adaptadores agregan `q` opcionalmente y mantienen intactos los callers existentes. Si se indica `career_id`, debe ser un UUID único; los valores duplicados, estructurados o inválidos muestran un error sin consultar la API, nunca un listado de alcance más amplio.

## Crear una asignatura

El formulario consulta `GET /careers` sin paginación (permiso `careers:read`). Si el filtro de carrera coincide con una opción, aparece preseleccionada y se puede cambiar. Sin carreras disponibles o si falla la consulta, la creación queda deshabilitada sin ocultar el listado. Para crear una asignatura se requiere `subjects:write`: `POST /subjects` envía el nombre recortado (`name`) y el UUID de la carrera elegida (`career_id`).
