# Demo principal de DevPulse

[Ver MP4 (1:38)](https://github.com/Nivi018/devpulse/releases/download/v0.1.0/devpulse-demo-principal.mp4) · [Subtítulos SRT](devpulse-demo-principal.srt)

Grabación real del navegador con datos ficticios, narración en español y subtítulos integrados. Para mostrar todo el ciclo de una alerta en un video breve, la demo adelanta el reloj de evaluación entre las dos muestras. No se muestran secretos.

### 0:00 · Acceso privado

DevPulse ayuda a responder dos preguntas: qué servicio empeoró y qué ruta explica el cambio. Empezamos con una cuenta de administrador.

### 0:08 · Tablero de observabilidad

El tablero reúne solicitudes, errores del servidor y latencia p95. Es el tiempo bajo el que termina el 95 % de las solicitudes.

### 0:18 · Comparación de periodos

Selecciono siete días y los comparo con los siete anteriores. Los rankings separan errores y latencia. En errores destaca la ruta de pago, checkout.

### 0:28 · Diagnóstico y exportación

Al abrir la ruta, el tablero conserva el periodo y filtra por servicio, método y endpoint. El CSV exporta el reporte con esos filtros.

### 0:37 · Administración

En Administración creo una cuenta de solo lectura y genero un token para el servicio de prueba. Ese token solo puede enviar eventos de su propio servicio. Lo ocultamos en la grabación.

### 0:49 · Regla de alerta

La regla vigila el porcentaje de errores del servicio. Para abrir una alerta debe superar el 5 % en cinco minutos, con al menos tres solicitudes.

### 0:58 · Ingesta y alerta abierta

Envío tres respuestas 503 a la API. DevPulse alcanza el mínimo y abre la alerta en la bandeja. Reconocerla registra que ya la vimos; no la cierra.

### 1:08 · Diagnóstico histórico

Desde la alerta abro el diagnóstico. El tablero muestra los datos del servicio en la ventana exacta de la evaluación, no los del momento actual.

### 1:17 · Recuperación

En la siguiente ventana envío tres respuestas saludables. La tasa cae al 0 % y la alerta se recupera. La apertura y la recuperación quedan en el historial.

### 1:27 · Permisos de lector

Como lector puedo consultar y exportar reportes, pero no cambiar reglas ni credenciales. Todo el recorrido funciona en local, sin depender de Slack.
