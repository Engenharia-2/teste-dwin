const { SerialPort } = require('serialport');

const port = new SerialPort({
    path: 'COM8',       // ALTERE para sua porta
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

    // DGUS:
    // 5A A5 = Header
    // 05    = quantidade de bytes seguintes
    // 82    = escrever VP
    // 10 00 = VP 0x1000
    // 04 D2 = 1234

    const comando = Buffer.from([
        0x5A, 0xA5,
        0x05,
        0x82,
        0x10, 0x00,
        0x04, 0xD2
    ]);

    console.log('Enviando:', comando.toString('hex'));

    port.write(comando, (erro) => {

        if (erro) {
            console.error('Erro no envio:', erro.message);
            return;
        }

        console.log('Comando enviado com sucesso!');
    });
});