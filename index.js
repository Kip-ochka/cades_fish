'use strict';

const defaultRequestOptions = {
    containerName: "FNS_SBER_IP_IVANOV_02.12.2026_1530",
    distinguishedName: String.raw`2.5.4.3=\"ООО \"\"ПОЭМА\"\"\", 2.5.4.4=Пушкин, 2.5.4.42=Александр Сергеевич, 2.5.4.6=RU, 2.5.4.8=г. МОСКВА, 2.5.4.7=МОСКВА, 2.5.4.9=\"ул МНЁВИКИ, Д 18, ПОМЕЩ 1П\", 2.5.5.10=\"ООО \"\"ПОЭМА\"\"\", 2.5.4.12=, 1.2.643.100.1=8266499682089, 1.2.643.100.3=05794913511, 1.2.643.3.131.1.1=631516206732, 1.2.643.100=325489231, 1.8.840.113549.1.9.1=test@mail.com`,
    isNeedToLocalInstall: false,
};

const distinguishedNameInput = document.getElementById('distinguished-name');
const requestForm = document.getElementById('request-form');
const containerNameInput = document.getElementById('container-name');
const localInstallSwitch = document.getElementById('local-install');
const createButton = document.getElementById('create-request');
const readButton = document.getElementById('read-certificates');
const output = document.getElementById('output');

containerNameInput.defaultValue = defaultRequestOptions.containerName;
distinguishedNameInput.defaultValue = defaultRequestOptions.distinguishedName;
localInstallSwitch.defaultChecked = defaultRequestOptions.isNeedToLocalInstall;
document.getElementById('container-name-example').textContent = defaultRequestOptions.containerName;

// Загрузчик начинает работу при открытии страницы. Обработчики формы ждут его готовности.
window.cadesplugin?.catch?.(() => {});

// Чтение сертификатов. Нам нужны сертификаты из доступных ключевых контейнеров.

function readCertificates() {
    return window.cadesplugin.async_spawn(function* () {
        // Открываем хранилище сертификатов в контейнерах закрытых ключей.
        const store = yield window.cadesplugin.CreateObjectAsync('CAdESCOM.Store');
        yield store.Open(window.cadesplugin.CADESCOM_CONTAINER_STORE);

        try {
            const certificates = yield store.Certificates;
            const count = yield certificates.Count;
            const result = [];

            // Коллекция КриптоПро нумеруется с 1. Серийный номер берём у самого сертификата.
            for (let index = count; index > 0; index--) {
                const certificate = yield certificates.Item(index);
                result.push({
                    subjectName: yield certificate.SubjectName,
                    issuerName: yield certificate.IssuerName,
                    serialNumber: yield certificate.SerialNumber,
                    thumbprint: yield certificate.Thumbprint,
                    validFrom: yield certificate.ValidFromDate,
                    validTo: yield certificate.ValidToDate,
                });
            }
            return {count, certificates: result};
        } finally {
            // Закрываем хранилище и при успешном чтении, и при ошибке плагина.
            yield store.Close();
        }
    });
}

// Тестирование. Читаем Subject из PKCS#10, который вернул плагин, и сравниваем значения по OID.

function* readDerElements(bytes) {
    let offset = 0;
    while (offset < bytes.length) {
        const tag = bytes[offset++];
        let length = bytes[offset++];
        if (length >= 0x80) {
            const lengthBytes = length & 0x7f;
            if (lengthBytes === 0 || lengthBytes > 4 || offset + lengthBytes > bytes.length) {
                throw new Error('Некорректная длина поля DER.');
            }
            length = 0;
            for (let index = 0; index < lengthBytes; index++) {
                length = length * 256 + bytes[offset++];
            }
        }
        const end = offset + length;
        if (!Number.isInteger(end) || end > bytes.length) {
            throw new Error('Неполное поле DER.');
        }
        yield {tag, bytes: bytes.subarray(offset, end)};
        offset = end;
    }
}

function decodeOid(bytes) {
    const arcs = [];
    let value = 0n;
    for (const byte of bytes) {
        value = (value << 7n) | BigInt(byte & 0x7f);
        if ((byte & 0x80) === 0) {
            arcs.push(value);
            value = 0n;
        }
    }
    if (!arcs.length || (bytes[bytes.length - 1] & 0x80) !== 0) {
        throw new Error('Некорректный OID в DN запроса.');
    }
    const first = arcs.shift();
    const root = first < 40n ? 0n : first < 80n ? 1n : 2n;
    return [root, first - root * 40n, ...arcs].join('.');
}

function decodeSubjectValue({tag, bytes}) {
    if (tag === 0x1e) {
        return new TextDecoder('utf-16be', {fatal: true, ignoreBOM: true}).decode(bytes);
    }
    if (tag === 0x0c || ([0x12, 0x13, 0x14, 0x16, 0x1a].includes(tag) && bytes.every(byte => byte < 0x80))) {
        return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    }
    throw new Error(`Неподдерживаемый тип значения DN (ASN.1 0x${tag.toString(16)}).`);
}

function readRequestSubject(request, expectedOids) {
    const base64 = request.replace(/-----(?:BEGIN|END) (?:NEW )?CERTIFICATE REQUEST-----|\s/g, '');
    const [csr, extra] = readDerElements(Uint8Array.from(atob(base64), char => char.charCodeAt(0)));
    if (csr?.tag !== 0x30 || extra) {
        throw new Error('Некорректная структура PKCS#10.');
    }
    const [info] = readDerElements(csr.bytes);
    if (info?.tag !== 0x30) {
        throw new Error('В запросе отсутствует CertificationRequestInfo.');
    }
    const [version, subject] = readDerElements(info.bytes);
    if (version?.tag !== 0x02 || subject?.tag !== 0x30) {
        throw new Error('В запросе отсутствует имя субъекта.');
    }

    const attributes = new Map();
    for (const rdn of readDerElements(subject.bytes)) {
        if (rdn.tag !== 0x31) {
            throw new Error('Некорректная группа атрибутов DN в запросе.');
        }
        for (const attribute of readDerElements(rdn.bytes)) {
            const [type, value, extraField] = readDerElements(attribute.bytes);
            if (attribute.tag !== 0x30 || type?.tag !== 0x06 || !value || extraField) {
                throw new Error('Некорректный атрибут DN в запросе.');
            }
            const oid = decodeOid(type.bytes);
            if (!expectedOids.has(oid)) continue;
            if (!attributes.has(oid)) attributes.set(oid, []);
            attributes.get(oid).push(decodeSubjectValue(value));
        }
    }
    return attributes;
}

function parseExpectedSubject(dn) {
    // Учитываем экранированные кавычки образца только при сравнении значений.
    const text = dn.trim().replaceAll('\\"', '"');
    const names = new Map([
        ['CN', '2.5.4.3'], ['SN', '2.5.4.4'], ['O', '2.5.4.10'],
        ['G', '2.5.4.42'], ['GN', '2.5.4.42'], ['INN', '1.2.643.3.131.1.1'],
    ]);
    const attributes = new Map();
    const field = /\s*(?:OID\.)?([\w.]+)\s*=\s*("(?:[^"]|"")*"|[^",;+]*?)\s*(?:[,;+]|$)/iy;
    let offset = 0;
    while (offset < text.length) {
        field.lastIndex = offset;
        const match = field.exec(text);
        if (!match) {
            throw new Error(`Не удалось разобрать переданный DN с позиции ${offset + 1}.`);
        }
        const [, key, rawValue] = match;
        const oid = names.get(key.toUpperCase()) ?? key;
        const value = rawValue.startsWith('"') ? rawValue.slice(1, -1).replaceAll('""', '"') : rawValue;
        if (!attributes.has(oid)) attributes.set(oid, []);
        attributes.get(oid).push(value);
        offset = field.lastIndex;
    }
    return attributes;
}

function checkRequestSubject(request, dn) {
    try {
        const expected = parseExpectedSubject(dn);
        const fields = new Map([
            ['2.5.4.3', 'Название организации (CN)'],
            ['2.5.4.4', 'Фамилия'],
            ['2.5.4.42', 'Имя и отчество'],
            ['1.2.643.3.131.1.1', 'ИНН'],
        ]);
        for (const oid of ['2.5.4.10', '2.5.5.10']) {
            if (expected.has(oid)) fields.set(oid, 'Название организации');
        }
        const actual = readRequestSubject(request, fields);
        const attributes = Array.from(fields, ([oid, field]) => {
            const expectedValues = (expected.get(oid) ?? []).sort();
            const actualValues = (actual.get(oid) ?? []).sort();
            return {
                oid,
                field,
                expected: expectedValues,
                actual: actualValues,
                matches: expectedValues.length > 0 && expectedValues.length === actualValues.length &&
                    expectedValues.every((value, index) => value === actualValues[index]),
            };
        });
        return {passed: attributes.every(attribute => attribute.matches), attributes};
    } catch (error) {
        return {passed: null, error: error.message};
    }
}

// Генерация запроса PKCS#10. Настраиваем ключ, заполняем Subject и формируем запрос через КриптоПро.

function encodeSubjectSignTool(name) {
    const shortName = Array.from(name).slice(0, 127).join('');
    const bytes = new TextEncoder().encode(shortName);
    const length = bytes.length;
    const header = [0x0c];
    if (length < 0x80) {
        header.push(length);
    } else if (length <= 0xff) {
        header.push(0x81, length);
    } else {
        header.push(0x82, length >> 8, length & 0xff);
    }
    return btoa(String.fromCharCode(...header, ...bytes));
}

// Флаг isNeedToLocalInstall управляет составом запроса: при true в PKCS#10 добавляется OID 1.2.643.100.114 со значением 1.
function createCertRequest({containerName, distinguishedName, isNeedToLocalInstall = false}) {
    return window.cadesplugin.async_spawn(function* () {
        // About нужен для настройки фильтров носителей и чтения сведений о криптопровайдере.
        const oAbout = yield window.cadesplugin.CreateObjectAsync('CAdESCOM.About');
        // Выбираем носители с интерфейсом смарт-карты для создания контейнера.
        yield oAbout.MediaFilter(window.cadesplugin.MEDIA_TYPE_SCARD);

        // По шаблону имён отбираем считыватели, поддерживаемые в этом сценарии.
        yield oAbout.ReaderFilter(
            window.cadesplugin.ENABLE_ANY_CARRIER_TYPE,
            0,
            '.*(rutoken_ecp|rutoken_crypt|pkcs11_rutoken|rutoken_lt|IC_VPN|pkcs11_esmarttoken_gost|MSkey|pkcs11_jacarta_gost|JACARTA|JACARTA_LT|ETOKEN_JAVA).*',
        );

        // Для провайдера ГОСТ Р 34.10-2012 типа 80 проверяем основную версию.
        // Имя и версия понадобятся для расширения SubjectSignTool.
        const cspName = yield oAbout.CSPName(80);
        const cspVersion = yield oAbout.CSPVersion('', 80);
        const major = yield cspVersion.MajorVersion;

        if (major < 5) {
            throw new Error('Версия криптопровайдера ниже версии 5.0');
        }

        const minor = yield cspVersion.MinorVersion;
        const sCSPName = (cspName.startsWith('Crypto-Pro') ? 'СКЗИ: "КриптоПро CSP"' : cspName) + ` версия ` + major + `.` + minor;

        // Задаём параметры ключа и имя контейнера, которое передал вызывающий код.
        const PKey = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX509PrivateKey');

        yield PKey.propset_ProviderName('Crypto-Pro GOST R 34.10-2012 Cryptographic Service Provider');
        yield PKey.propset_ProviderType(80);
        yield PKey.propset_KeySpec(window.cadesplugin.AT_KEYEXCHANGE);

        yield PKey.propset_ContainerName(containerName);

        const CertificateRequestPkcs10 = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX509CertificateRequestPkcs10');

        // Инициализируем запрос для текущего пользователя с этим ключом.
        yield CertificateRequestPkcs10.InitializeFromPrivateKey(0x1, PKey, '');

        const DistinguishedName = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX500DistinguishedName');

        // Просим КриптоПро закодировать переданную строку DN и используем её как Subject.
        yield DistinguishedName.Encode(distinguishedName);

        yield CertificateRequestPkcs10.propset_Subject(DistinguishedName);

        // В KeyUsage запрашиваем цифровую подпись, неотказуемость и шифрование ключей и данных.
        const KeyUsageExtension = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX509ExtensionKeyUsage');
        const CERT_DATA_ENCIPHERMENT_KEY_USAGE = 0x10;
        const CERT_KEY_ENCIPHERMENT_KEY_USAGE = 0x20;
        const CERT_DIGITAL_SIGNATURE_KEY_USAGE = 0x80;
        const CERT_NON_REPUDIATION_KEY_USAGE = 0x40;

        yield KeyUsageExtension.InitializeEncode(
            CERT_KEY_ENCIPHERMENT_KEY_USAGE |
                CERT_DATA_ENCIPHERMENT_KEY_USAGE |
                CERT_DIGITAL_SIGNATURE_KEY_USAGE |
                CERT_NON_REPUDIATION_KEY_USAGE,
        );

        const extensions = yield CertificateRequestPkcs10.X509Extensions;
        // В SubjectSignTool (1.2.643.100.111) записываем имя и версию криптопровайдера как DER UTF8String.

        var oOID = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CObjectId');
        yield oOID.InitializeFromValue('1.2.643.100.111');

        var oSubjectSignTool = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX509Extension');
        const base64String = encodeSubjectSignTool(sCSPName);

        var XCN_CRYPT_STRING_BASE64 = 0x1;
        yield oSubjectSignTool.Initialize(oOID, 0x1, base64String);
        yield extensions.Add(oSubjectSignTool);
        // Флаг сценария локальной установки добавляет в запрос IdentificationKind.
        if (isNeedToLocalInstall) {
            var oOID114 = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CObjectId');
            yield oOID114.InitializeFromValue('1.2.643.100.114');

            var oExt114 = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX509Extension');

            // IdentificationKind = 1 означает удалённую идентификацию с квалифицированной ЭП.
            // Значение передаём как DER INTEGER в Base64.
            var intBytes = [0x02, 0x01, 0x01];
            var base64Int = btoa(String.fromCharCode.apply(null, new Uint8Array(intBytes)));

            yield oExt114.Initialize(oOID114, XCN_CRYPT_STRING_BASE64, base64Int);
            yield extensions.Add(oExt114);
        }
        yield extensions.Add(KeyUsageExtension);

        const Enroll = yield window.cadesplugin.CreateObjectAsync('X509Enrollment.CX509Enrollment');

        yield Enroll.InitializeFromRequest(CertificateRequestPkcs10);

        // КриптоПро формирует подписанный PKCS#10 и отдаёт Base64 с заголовком запроса.
        const certReq = yield Enroll.CreateRequest(window.cadesplugin.XCN_CRYPT_STRING_BASE64HEADER);

        // Возвращаем полное имя контейнера, которое назначил криптопровайдер.
        const containerPath = yield PKey.UniqueContainerName;

        return {
            certificateRequest: certReq,
            containerName,
            containerPath,
            // Сверку выполняем по готовому PKCS#10 в JavaScript.
            subjectCheck: checkRequestSubject(certReq, distinguishedName),
        };
    });
}

// Интерфейс. Запускаем операции с формы и показываем их результат.

async function showResult(progress, errorLabel, operation) {
    createButton.disabled = true;
    readButton.disabled = true;
    output.textContent = progress;

    try {
        output.textContent = JSON.stringify(await operation(), null, 2);
    } catch (error) {
        output.textContent = `${errorLabel}: ${error?.message ?? String(error)}`;
    } finally {
        createButton.disabled = false;
        readButton.disabled = false;
    }
}

requestForm.addEventListener('submit', (event) => {
    event.preventDefault();
    return showResult('Создаём запрос…', 'Ошибка создания запроса', async () => {
        const containerName = containerNameInput.value;
        const distinguishedName = distinguishedNameInput.value;
        const isNeedToLocalInstall = localInstallSwitch.checked;
        await window.cadesplugin;
        return createCertRequest({containerName, distinguishedName, isNeedToLocalInstall});
    });
});

readButton.addEventListener('click', () => showResult('Считываем сертификаты…', 'Ошибка чтения сертификатов', async () => {
    await window.cadesplugin;
    return readCertificates();
}));
