import ipaddress
import socket
from urllib.parse import urlsplit

from app.utils.errors import ContentError


def validate_public_url(url: str) -> None:
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ContentError("INVALID_URL", "Only public HTTP and HTTPS URLs are supported.")
    if parsed.username or parsed.password:
        raise ContentError("INVALID_URL", "URLs containing credentials are not allowed.")
    host = parsed.hostname.lower().rstrip(".")
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        raise ContentError("UNSAFE_URL", "Private and local network addresses are not allowed.")
    try:
        addresses = {ipaddress.ip_address(host)}
    except ValueError:
        try:
            addresses = {ipaddress.ip_address(item[4][0]) for item in socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)}
        except socket.gaierror as exc:
            raise ContentError("HOST_NOT_FOUND", "The source host could not be resolved.") from exc
    if not addresses or any(not address.is_global for address in addresses):
        raise ContentError("UNSAFE_URL", "Private and local network addresses are not allowed.")
