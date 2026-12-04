# Historial de Odontología

La línea de tiempo aparece dentro de una asignación vigente ya seleccionada en **Mis pacientes asignados** o en el acceso clínico docente. No crea rutas de búsqueda ni amplía roles o permisos: el paciente sale de la asignación autorizada y el servicio backend vuelve a aplicar su autorización.

Muestra únicamente registros odontológicos finalizados: informes cerrados de Cirugía Oral I, informes cerrados de Endodoncia (con o sin alta registrada) y procedimientos aprobados de Higiene II. El trabajo en curso permanece en sus módulos. Un resultado vacío significa solamente «no hay registros finalizados visibles»; no permite inferir que el paciente no exista. La consulta y su paginación son independientes de los filtros de las listas clínicas.

Los enlaces se ofrecen solo cuando el `draft_id` coincide con una ficha ya presente en la lista cargada y autorizada del mismo paciente y contexto. Las demás entradas permanecen visibles sin enlace. Los estados 401, 403, parámetros inválidos y errores de servicio se presentan por separado del estado vacío.

Verificación del frontend con datos sintéticos y fetch simulado únicamente; no requiere ni usa el backend, una base de datos o datos reales.
