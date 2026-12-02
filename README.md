# Проверка расширения CAdES

Проект создаёт запрос на сертификат PKCS#10 и считывает сертификаты из ключевых контейнеров. Для работы нужны КриптоПро CSP 5.0 или новее и браузер с настроенным расширением CAdES. npm и сборка не требуются.

## Где искать код

| Файл | Содержимое |
| --- | --- |
| [index.html](index.html) | Форма с полями, переключателем, двумя кнопками и областью результата. |
| [index.js](index.js) | Значения формы по умолчанию, обработчики кнопок и вызовы КриптоПро. |
| [standalone.js](standalone.js) | Те же операции для запуска без формы. Параметры находятся в начале файла, примеры вызовов — в конце. |
| [cadesplugin.js](cadesplugin.js) | Загрузчик КриптоПро. Подключается первым и предоставляет `window.cadesplugin`. |

В обоих файлах с операциями блоки отмечены комментариями.

- `createCertRequest` формирует PKCS#10 с введённым DN и именем контейнера. Возвращает `certificateRequest`, `containerName` и исходный `containerPath` из КриптоПро.
- `checkRequestSubject` читает `Subject` из готового запроса. Сверяет название организации, фамилию, имя и отчество, а также ИНН со значениями из переданного DN.
- `readCertificates` считывает сертификаты из доступных ключевых контейнеров и возвращает серийные номера напрямую из `Certificate.SerialNumber`.

## Как изменить тестовые данные

Для разового запуска со страницы отредактируйте поля и переключатель в форме. Чтобы изменить начальные значения страницы для следующих запусков, поправьте объект `defaultRequestOptions` в начале [index.js](index.js). Для версии без формы меняйте объект `requestOptions` в начале [standalone.js](standalone.js).

| Параметр | Что указать |
| --- | --- |
| `containerName` | Готовое имя контейнера. Поле формы принимает латинские буквы, цифры и символы `.`, `_`, `-`. Пример рядом с полем берётся из начального значения. |
| `distinguishedName` | Полный DN одной строкой. В поле формы вставляйте его напрямую. При редактировании объекта в JS сохраняйте синтаксис строкового литерала и кавычки внутри значений DN. |
| `isNeedToLocalInstall` | `true` добавляет в PKCS#10 расширение `1.2.643.100.114` со значением `1`. В интерфейсе этот параметр задаёт переключатель «Локальная установка сертификата». |

Сверка автоматически берёт ожидаемые значения из того DN, с которым запущен запрос. Если меняется сам набор проверяемых OID, обновите список `fields` в функции `checkRequestSubject` в обоих JS-файлах.

## Как запустить

Для запуска с формой откройте `index.html`. Если загрузка плагина через `file://` заканчивается таймаутом, выберите один из вариантов локального HTTP-сервера ниже. Запускайте команды из папки с `index.html`.

После запуска откройте [http://127.0.0.1:8000/](http://127.0.0.1:8000/) в браузере с настроенным расширением. Чтобы остановить сервер, нажмите Ctrl+C в терминале.

### Python

```powershell
py -m http.server 8000 --bind 127.0.0.1
```

### Java

В JDK 18 и новее есть встроенный сервер статических файлов.

```powershell
jwebserver -b 127.0.0.1 -p 8000
```

[Документация jwebserver](https://docs.oracle.com/en/java/javase/18/docs/specs/man/jwebserver.html)

### Node.js

Вставьте этот блок в PowerShell. Он использует только встроенные модули Node.js.

```powershell
@'
const http = require('node:http');
const fs = require('node:fs');

const files = new Map([
    ['/', 'index.html'],
    ['/index.html', 'index.html'],
    ['/cadesplugin.js', 'cadesplugin.js'],
    ['/index.js', 'index.js'],
    ['/standalone.html', 'standalone.html'],
    ['/standalone.js', 'standalone.js'],
]);

http.createServer((request, response) => {
    const file = files.get(request.url.split('?', 1)[0]);
    if (request.method !== 'GET' || !file) {
        response.writeHead(404).end();
        return;
    }

    fs.readFile(file, (error, content) => {
        if (error) {
            response.writeHead(500).end();
            return;
        }
        const type = file.endsWith('.html') ? 'text/html' : 'text/javascript';
        response.writeHead(200, {'Content-Type': type + '; charset=utf-8'}).end(content);
    });
}).listen(8000, '127.0.0.1', () => console.log('http://127.0.0.1:8000/'));
'@ | node
```

### Kotlin

Для Kotlin/JVM с JDK 18 или новее сохраните следующий код в `serve.kts` рядом с `index.html`.

```kotlin
import com.sun.net.httpserver.SimpleFileServer
import java.net.InetSocketAddress
import java.nio.file.Path
import java.util.concurrent.CountDownLatch

val server = SimpleFileServer.createFileServer(
    InetSocketAddress("127.0.0.1", 8000),
    Path.of(".").toAbsolutePath().normalize(),
    SimpleFileServer.OutputLevel.INFO
)
server.start()
println("http://127.0.0.1:8000/")
CountDownLatch(1).await()
```

```powershell
kotlinc -script serve.kts
```

[API SimpleFileServer](https://docs.oracle.com/en/java/javase/18/docs/api/jdk.httpserver/com/sun/net/httpserver/SimpleFileServer.html) · [Запуск скриптов Kotlin](https://kotlinlang.org/docs/command-line.html#run-scripts)

### Standalone

`standalone.js` запускает операции в браузере без полей и кнопок. Для запуска нужны три файла в одной папке. Возьмите `cadesplugin.js` и `standalone.js` из проекта и создайте рядом `standalone.html` с таким содержимым.

```html
<!doctype html>
<html lang="ru">
<head>
    <meta charset="utf-8">
    <title>Проверка CAdES</title>
    <script defer src="./cadesplugin.js"></script>
    <script defer src="./standalone.js"></script>
</head>
<body></body>
</html>
```

Для создания запроса заполните `requestOptions` в начале `standalone.js`. В конце файла уберите начальные `//` у нужного вызова.

```js
// createCertRequest(requestOptions).then(console.log, console.error);
// readCertificates().then(console.log, console.error);
```

- Первый вызов создаёт PKCS#10 и сверяет DN в готовом запросе.
- Второй вызов считывает сертификаты и их серийные номера. Для него заполнять `requestOptions` не требуется.

Можно включить один или оба вызова. Они выполняются при каждой загрузке страницы.

Откройте [standalone.html на локальном сервере](http://127.0.0.1:8000/standalone.html) в браузере с КриптоПро. Откройте инструменты разработчика клавишей F12, выберите вкладку «Консоль» и перезагрузите страницу, чтобы увидеть вывод.

- У результата создания запроса раскройте `certificateRequest` для просмотра PKCS#10 и `subjectCheck` для просмотра сверки DN.
- У результата чтения сертификатов раскройте `certificates` и найдите `serialNumber` у нужного сертификата. Поле `count` содержит количество найденных сертификатов.
- Ошибки выводятся в той же консоли.

## Как читать результат сверки

После генерации результат содержит объект `subjectCheck`. Для каждого проверяемого атрибута в `attributes` указаны OID, ожидаемые и фактические значения.

| `subjectCheck.passed` | Что означает |
| --- | --- |
| `true` | Все проверяемые значения совпали. |
| `false` | Есть отсутствующее поле или расхождение. Ищите строки с `matches: false`. |
| `null` | Сверку выполнить не удалось. Причина указана в `subjectCheck.error`. |
