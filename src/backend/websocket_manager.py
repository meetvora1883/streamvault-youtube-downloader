"""WebSocket broadcaster that delivers events only to the owning session."""
import asyncio, json


class WebSocketManager:
    def __init__(self):
        self.clients: dict = {}  # ws -> owner
        self.loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop): self.loop = loop

    def register(self, ws, owner): self.clients[ws] = owner

    def disconnect(self, ws): self.clients.pop(ws, None)

    async def _send(self, owner, text: str):
        for ws, o in list(self.clients.items()):
            if owner is not None and o != owner: continue
            try: await ws.send_text(text)
            except Exception: self.disconnect(ws)

    def emit(self, event: dict, owner=None):
        """Thread-safe. owner=None broadcasts to everyone (heartbeats only)."""
        if not self.loop or not self.clients: return
        asyncio.run_coroutine_threadsafe(self._send(owner, json.dumps(event)), self.loop)


manager = WebSocketManager()
