const { SerialPort } = require('serialport');

// ================================
// CONFIGURAÇÃO DA PORTA SERIAL
// ================================

// Altere para a porta do seu adaptador DB9-USB
const PORTA = 'COM8';

// Mesmo baud rate configurado na DWIN
const BAUD_RATE = 115200;

// VP da Progress Bar
const VP_PROGRESS_BAR = 0x6000;

const port = new SerialPort({
    path: PORTA,
    baudRate: BAUD_RATE,
    dataBits: 8,
    stopBits: 1,
    parity: 'none'
});

// ================================
// ENVIO PARA A DWIN
// ================================

function enviarValorVP(vp, valor) {

    const vpHigh = (vp >> 8) & 0xFF;
    const vpLow = vp & 0xFF;

    const valorHigh = (valor >> 8) & 0xFF;
    const valorLow = valor & 0xFF;

    const pacote = Buffer.from([
        0x5A,
        0xA5,
        0x05,
        0x82,
        vpHigh,
        vpLow,
        valorHigh,
        valorLow
    ]);

    port.write(pacote, (erro) => {

        if (erro) {
            console.error('Erro ao enviar:', erro.message);
            return;
        }

        console.log(
            `Progress Bar: ${valor}% | TX:`,
            pacote.toString('hex').toUpperCase()
        );
    });
}

// ================================
// SIMULAÇÃO DA PROGRESS BAR
// ================================

let valorAtual = 0;

function atualizarProgressBar() {

    // Gera uma variação entre -10 e +10
    let variacao = Math.floor(Math.random() * 21) - 10;

    // Evita ficar parado
    if (variacao === 0) {
        variacao = 1;
    }

    valorAtual += variacao;

    // Mantém obrigatoriamente entre 0 e 100
    if (valorAtual > 100) {
        valorAtual = 100;
    }

    if (valorAtual < 0) {
        valorAtual = 0;
    }

    enviarValorVP(VP_PROGRESS_BAR, valorAtual);
}

// ================================
// INICIALIZAÇÃO
// ================================

port.on('open', () => {

    console.log('--------------------------------');
    console.log('DWIN Progress Bar Test');
    console.log(`Porta: ${PORTA}`);
    console.log(`Baud Rate: ${BAUD_RATE}`);
    console.log('VP: 0x6000');
    console.log('Range: 0 - 100');
    console.log('--------------------------------');

    // Inicializa a barra em zero
    enviarValorVP(VP_PROGRESS_BAR, 0);

    // Atualiza a cada 500 ms
    setInterval(atualizarProgressBar, 500);
});

port.on('error', (erro) => {
    console.error('Erro na porta serial:', erro.message);
});