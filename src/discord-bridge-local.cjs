// arRPC 3.6.0 does not expose a bind address for its browser bridge.
const { Server } = require('node:net');

const listen = Server.prototype.listen;
Server.prototype.listen = function (port, host, ...args) {
  if (port === 1337 && host == null) {
    return listen.call(this, port, '127.0.0.1', ...args);
  }
  return listen.apply(this, arguments);
};
