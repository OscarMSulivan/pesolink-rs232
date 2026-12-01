import { execFile } from 'node:child_process';
import net from 'node:net';

const port = Number(process.env.PORT) || 3000;
const url = `http://localhost:${port}`;
let attempts = 0;

function checkPort() {
  const socket = net.createConnection({ host: '127.0.0.1', port });
  socket.setTimeout(400);

  socket.once('connect', () => {
    socket.destroy();
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {
      process.exit(0);
    });
  });

  const retry = () => {
    socket.destroy();
    attempts += 1;
    if (attempts < 40) {
      setTimeout(checkPort, 400);
    } else {
      process.exit(0);
    }
  };

  socket.once('error', retry);
  socket.once('timeout', retry);
}

checkPort();
