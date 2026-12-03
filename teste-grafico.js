const { SerialPort } = require('serialport');

const port = new SerialPort({
    path: 'COM8',          // ALTERE para sua porta
    baudRate: 115200,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    autoOpen: false
});

port.open((erro) => {

    if (erro) {
        console.error('Erro ao abrir porta:', erro.message);
        return;
    }

    console.log('Porta serial aberta!');
    console.log('Iniciando envio para Curve Display - Canal 0');

    let angulo = 0;

    setInterval(() => {

        // Gera valor aproximadamente entre 100 e 900
        const valor = Math.round(
            500 + 400 * Math.sin(angulo)
        );

        angulo += 0.15;

        enviarParaGrafico(valor);

    }, 100);
});


function enviarParaGrafico(valor) {

    const highByte = (valor >> 8) & 0xFF;
    const lowByte  = valor & 0xFF;

    /*
        Frame DGUS:

        5A A5
        0B
        82
        03 10
        5A A5
        01 00
        00 01
        XX XX

        0310 = interface do Curve Display
        5AA5 = inicia escrita no buffer
        0100 = 1 bloco/canal
        0001 = canal 0 + 1 word
        XXXX = valor
    */

    const frame = Buffer.from([
        0x5A, 0xA5,
        0x0B,
        0x82,
        0x03, 0x10,
        0x5A, 0xA5,
        0x01, 0x00,
        0x00, 0x01,
        highByte, lowByte
    ]);

    port.write(frame, (erro) => {

        if (erro) {
            console.error('Erro no envio:', erro.message);
            return;
        }

        console.log('Valor enviado:', valor);
    });
}