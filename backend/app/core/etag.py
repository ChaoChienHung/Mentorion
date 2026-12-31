"""ETag for JSON answers, so a browser that already has the same data downloads nothing."""

from hashlib import blake2b

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class JsonEtagMiddleware:
    """Answers 304 when `If-None-Match` names the current body.

    The answer is still computed; what is saved is compressing, sending and storing it again. `no-cache` makes the
    browser ask every time, so nobody sees old data.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] != "GET":
            await self.app(scope, receive, send)
            return

        known = Headers(scope=scope).get("if-none-match", "")
        start: Message | None = None
        chunks: list[bytes] = []

        async def tagged_send(message: Message) -> None:
            nonlocal start
            if message["type"] == "http.response.start":
                headers = Headers(raw=message["headers"])
                if (
                    message["status"] == 200
                    and headers.get("content-type", "").startswith("application/json")
                    and "etag" not in headers
                    and "cache-control" not in headers
                ):
                    start = message
                    return
            if start is None or message["type"] != "http.response.body":
                await send(message)
                return

            chunks.append(message.get("body", b""))
            if message.get("more_body", False):
                return
            body = b"".join(chunks)
            # Weak: the compressed and the plain body share it.
            etag = f'W/"{blake2b(body, digest_size=16).hexdigest()}"'
            headers = MutableHeaders(raw=start["headers"])
            headers["ETag"] = etag
            headers["Cache-Control"] = "private, no-cache"
            if etag in (tag.strip() for tag in known.split(",")):
                start["status"] = 304
                del headers["content-length"]
                body = b""
            start["headers"] = headers.raw
            await send(start)
            await send({"type": "http.response.body", "body": body})

        await self.app(scope, receive, tagged_send)
