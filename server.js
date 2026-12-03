const express = require('express');
const { SerialPort } = require('serialport');

const app = express();

let valorDwin = 0;
let rxBuffer = Buffer.alloc(0);


// ======================================================
// PORTA SERIAL
// ======================================================

const port = new SerialPort({
    path: 'COM8',       // ALTERE se necessário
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

    console.log('Porta serial aberta com sucesso.');
});


// ======================================================
// RECEPÇÃO SERIAL
// ======================================================

port.on('data', (data) => {

    // Acrescenta os novos bytes ao buffer
    rxBuffer = Buffer.concat([
        rxBuffer,
        data
    ]);

    processarBuffer();
});


// ======================================================
// PROCESSAMENTO DOS FRAMES DGUS
// ======================================================

function processarBuffer() {

    while (rxBuffer.length >= 3) {

        // Procura pelo cabeçalho 5A A5
        const inicio = encontrarHeader(rxBuffer);

        if (inicio === -1) {

            // Nenhum header encontrado.
            // Preserva um eventual 5A no final.
            if (
                rxBuffer.length > 0 &&
                rxBuffer[rxBuffer.length - 1] === 0x5A
            ) {
                rxBuffer = Buffer.from([0x5A]);
            }
            else {
                rxBuffer = Buffer.alloc(0);
            }

            return;
        }


        // Remove qualquer lixo anterior ao 5A A5
        if (inicio > 0) {
            rxBuffer = rxBuffer.subarray(inicio);
        }


        // Ainda precisamos de pelo menos:
        // 5A A5 LEN
        if (rxBuffer.length < 3) {
            return;
        }


        /*
            Estrutura DGUS:

            5A A5 LEN ...

            LEN informa quantos bytes existem
            DEPOIS do byte LEN.

            Portanto:

            tamanho total = 3 + LEN
        */

        const length = rxBuffer[2];

        const tamanhoFrame = 3 + length;


        // O frame ainda chegou incompleto
        if (rxBuffer.length < tamanhoFrame) {
            return;
        }


        // Extrai exatamente um frame
        const frame = rxBuffer.subarray(
            0,
            tamanhoFrame
        );


        // Remove esse frame do acumulador
        rxBuffer = rxBuffer.subarray(
            tamanhoFrame
        );


        interpretarFrame(frame);
    }
}


// ======================================================
// LOCALIZA HEADER 5A A5
// ======================================================

function encontrarHeader(buffer) {

    for (let i = 0; i < buffer.length - 1; i++) {

        if (
            buffer[i] === 0x5A &&
            buffer[i + 1] === 0xA5
        ) {
            return i;
        }
    }

    return -1;
}


// ======================================================
// INTERPRETA FRAME DGUS
// ======================================================

function interpretarFrame(frame) {

    console.log(
        'RX FRAME:',
        frame.toString('hex')
            .match(/.{1,2}/g)
            .join(' ')
    );


    /*
        Resposta que esperamos:

        5A A5 06
        83
        50 00
        01
        XX XX

        XX XX = valor do VP 5000
    */


    if (
        frame.length === 9 &&
        frame[3] === 0x83 &&
        frame[4] === 0x50 &&
        frame[5] === 0x00 &&
        frame[6] === 0x01
    ) {

        valorDwin = frame.readUInt16BE(7);

        console.log(
            'VP 0x5000 =',
            valorDwin
        );
    }
}


// ======================================================
// SOLICITA LEITURA DO VP 5000
// ======================================================

function lerVP5000() {

    if (!port.isOpen) {
        return;
    }


    const comando = Buffer.from([
        0x5A,
        0xA5,

        0x04,

        0x83,

        0x50,
        0x00,

        0x01
    ]);


    port.write(comando, (erro) => {

        if (erro) {
            console.error(
                'Erro ao solicitar VP:',
                erro.message
            );
        }
    });
}


// Consulta duas vezes por segundo
setInterval(
    lerVP5000,
    500
);


// ======================================================
// SERVIDOR WEB
// ======================================================

app.use(
    express.static('public')
);


app.get('/valor', (req, res) => {

    res.json({
        valor: valorDwin
    });
});


app.listen(3000, () => {

    console.log('');
    console.log('Servidor iniciado.');
    console.log('Abra no navegador:');
    console.log('http://localhost:3000');
    console.log('');
});