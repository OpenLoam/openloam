# Traer o llevarte tu blog

Puedes llevarte todas las entradas de tu blog a otra plataforma y traer entradas desde WordPress.

## Etiquetas e idiomas

Si tu sitio tiene varios idiomas, una etiqueta puede pertenecer a uno de esos idiomas o a todos los idiomas. Se elige en **Blog → Etiquetas**, al añadir una etiqueta o con el lápiz que tiene al lado.

- Al escribir una entrada se te ofrecen las etiquetas de su idioma y las de todos los idiomas.
- Las visitas ven una etiqueta en el filtro del blog solo si pertenece a su idioma, o a todos, y al menos una entrada en ese idioma la tiene.
- Si cambias el idioma de una entrada o de una etiqueta, las etiquetas ya elegidas se quedan en la entrada. En el formulario de la entrada están marcadas con su idioma.
- Dos etiquetas no pueden tener el mismo nombre, ni siquiera en idiomas distintos. Usa una sola etiqueta y ponla en **Todos los idiomas**.
- Cambiar el nombre de una etiqueta no cambia su dirección, así que los enlaces a ella siguen funcionando.

## Exportar

En **Blog**, elige **Exportar el blog** y un formato:

- **WordPress (WXR)**: el formato estándar para blogs. Lo leen WordPress (Herramientas → Importar) y otras plataformas que importan desde WordPress. Las imágenes quedan como enlaces a este sitio, así que mantenlo en marcha hasta que la plataforma nueva las haya descargado.
- **Markdown (zip)**: un archivo de texto por entrada con título, fecha, etiquetas e idioma al principio, además de todas las imágenes. Funciona con generadores de sitios como Hugo, Jekyll y Astro.

Se incluyen todas las entradas: publicadas, borradores y programadas. Los comentarios de un blog anterior se incluyen en el archivo de WordPress, pero no en el zip de Markdown. Los comentarios que has desactivado también están en el archivo: siguen ocultos si lo importas en otro sitio de este tipo, pero WordPress los muestra. No se incluyen los hilos de Discord, el ajuste «Mostrar en la página de inicio», el punto focal de la imagen de portada ni el fin de publicación programado.

## Importar de WordPress

1. Exporta en WordPress: **Herramientas → Exportar → Entradas** (o Todo el contenido). Obtienes un archivo .xml.
2. Para traer las imágenes, comprime la carpeta `wp-content/uploads` en un zip. En WordPress.com está **Exportar biblioteca de medios**.
3. En **Blog**, elige **Importar de WordPress**, selecciona el archivo .xml y, si lo tienes, el zip con las imágenes.
4. Elige el idioma de las entradas y revisa la vista previa. Muestra cuántas entradas se importarán, cuáles ya existen y qué se deja fuera.

Cómo funciona la importación:

- Las entradas pasan a ser **borradores**, salvo que marques **Conservar el estado de publicación**. Un borrador conserva su fecha original cuando lo publicas.
- Las entradas con **contraseña** en WordPress siempre se convierten en borradores, porque aquí las entradas no pueden tenerla. La vista previa las nombra.
- Las entradas existentes nunca se sobrescriben. Si una dirección está ocupada, la entrada nueva lleva un número al final. Una entrada con el mismo título y la misma dirección que otra existente se omite, así que puedes repetir la importación.
- Solo se importan las entradas del blog, no páginas como «Sobre mí». Las categorías y las etiquetas pasan a ser etiquetas. Las etiquetas nuevas pertenecen al idioma que elegiste para la importación; una etiqueta que ya tienes conserva su idioma. Si pertenece a otro idioma, recibes un mensaje con su nombre y puedes ponerla en **Todos los idiomas**.
- Las imágenes nunca se descargan del sitio antiguo. Las imágenes que falten en el zip se quitan de las entradas.
- Los nombres de los autores se incluyen y se muestran en las entradas (no se crean cuentas). Las visitas que usan una dirección antigua se redirigen a la entrada de aquí.
- Los comentarios aprobados también se incluyen, pero no los de entradas que ya existen aquí.

## Comentarios del blog anterior

Los comentarios importados se muestran debajo de la entrada, solo para leer. Los nombres, las direcciones de correo y otros datos de quienes los escribieron nunca se leen: cada comentario se muestra como «Lector» o «El autor», con su fecha. Aun así, puede haber un nombre mencionado en el propio texto.

- **Buscar y eliminar:** en **Blog**, elige **Comentarios antiguos**. Úsalo si alguien te pide que quites lo que escribió.
- **Desactivar en todo el blog:** la casilla de la parte superior de **Comentarios antiguos**.
- **Desactivar en una entrada:** abre la entrada y usa **Mostrar los comentarios del blog anterior**.

Los comentarios desactivados solo los ves tú como administrador.
