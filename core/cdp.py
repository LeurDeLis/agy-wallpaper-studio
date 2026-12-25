"""Lightweight Chrome DevTools Protocol client for Antigravity Desktop (no external deps)."""

import base64
import json
import os
import random
import socket
import struct
import urllib.parse
import urllib.request


class SimpleWS:
    """Minimal blocking RFC 6455 WebSocket client for local CDP inspection."""

    def __init__(self, ws_url: str, timeout: float = 15.0):
        parsed = urllib.parse.urlparse(ws_url)
        self.host = parsed.hostname or "127.0.0.1"
        self.port = parsed.port or 80
        self.path = parsed.path + (f"?{parsed.query}" if parsed.query else "")
        self.sock = socket.create_connection((self.host, self.port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {self.path} HTTP/1.1\r\n"
            f"Host: {self.host}:{self.port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WebSocket 握手连接已关闭")
            buf += chunk
        header, extra = buf.split(b"\r\n\r\n", 1)
        self.extra = bytearray(extra)
        if b"101" not in header.split(b"\r\n", 1)[0]:
            raise RuntimeError(f"WebSocket 握手失败: {header!r}")

    def _recv_exact(self, n: int) -> bytes:
        while len(self.extra) < n:
            chunk = self.sock.recv(max(65536, n - len(self.extra)))
            if not chunk:
                raise RuntimeError("WebSocket 读取中断")
            self.extra.extend(chunk)
        data = bytes(self.extra[:n])
        del self.extra[:n]
        return data

    def send_text(self, text: str) -> None:
        payload = text.encode("utf-8")
        frame = bytearray([0x81])
        n = len(payload)
        if n < 126:
            frame.append(0x80 | n)
        elif n < 65536:
            frame.append(0x80 | 126)
            frame.extend(struct.pack("!H", n))
        else:
            frame.append(0x80 | 127)
            frame.extend(struct.pack("!Q", n))
        mask = bytes(random.getrandbits(8) for _ in range(4))
        frame.extend(mask)
        frame.extend(bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
        self.sock.sendall(frame)

    def recv_text(self) -> str:
        chunks = []
        while True:
            b1, b2 = self._recv_exact(2)
            fin = (b1 & 0x80) != 0
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else None
            data = self._recv_exact(length)
            if masked and mask:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            if opcode == 0x8:
                raise RuntimeError("服务端关闭了 WebSocket")
            if opcode == 0x9:
                pong = bytearray([0x8A, 0x80 | len(data)])
                m = bytes(random.getrandbits(8) for _ in range(4))
                pong.extend(m)
                pong.extend(bytes(b ^ m[i % 4] for i, b in enumerate(data)))
                self.sock.sendall(pong)
                continue
            if opcode == 0xA:
                continue
            chunks.append(data)
            if fin:
                return b"".join(chunks).decode("utf-8", errors="replace")

    def call(self, msg_id: int, method: str, params: dict | None = None) -> dict:
        self.send_text(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.recv_text())
            if msg.get("id") == msg_id:
                if "error" in msg:
                    raise RuntimeError(f"CDP 错误: {msg['error']}")
                return msg.get("result", {})

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception:
            pass


def read_cdp_port() -> str:
    port_file = os.path.join(os.environ.get("APPDATA", ""), "Antigravity", "DevToolsActivePort")
    if not os.path.isfile(port_file):
        raise RuntimeError("未检测到 Antigravity DevToolsActivePort，请确认客户端已运行")
    with open(port_file, "r", encoding="utf-8") as f:
        port = f.readline().strip()
    if not port.isdigit():
        raise RuntimeError(f"无效的 CDP 端口: {port!r}")
    return port


def list_page_targets() -> tuple[str, list[dict]]:
    port = read_cdp_port()
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as resp:
        targets = json.loads(resp.read().decode("utf-8"))
    pages = [
        t for t in targets
        if t.get("type") == "page"
        and t.get("webSocketDebuggerUrl")
        and t.get("url", "").startswith("http://127.0.0.1:")
    ]
    return port, pages


def evaluate_all(js_expression: str, await_promise: bool = True) -> tuple[str, list[dict]]:
    """Run a JS script across every open Antigravity main window target."""
    port, pages = list_page_targets()
    if not pages:
        raise RuntimeError("未找到可用的 Antigravity 聊天页面")
    results = []
    for idx, target in enumerate(pages, start=1):
        ws = SimpleWS(target["webSocketDebuggerUrl"])
        try:
            res = ws.call(
                idx,
                "Runtime.evaluate",
                {
                    "expression": js_expression,
                    "returnByValue": True,
                    "awaitPromise": await_promise,
                },
            )
            if "exceptionDetails" in res:
                results.append({"id": target.get("id"), "ok": False, "error": res["exceptionDetails"]})
            else:
                results.append({"id": target.get("id"), "ok": True, "value": res.get("result", {}).get("value")})
        finally:
            ws.close()
    return port, results
