"""Browser and callback transport for an embedding application.

The transport owns the browser and the one-use loopback listener. Hanakura owns
provider configuration, state, PKCE, code exchange, token storage and refresh.
"""

import logging
import threading
from typing import TYPE_CHECKING, Protocol
from urllib.parse import parse_qs

from hanakura.core.auth.clients import Flow
from hanakura.core.auth.models import AuthErrorReason, AuthStart
from hanakura.core.errors import ValidationError

if TYPE_CHECKING:
    from hanakura.core.auth.service import CivitaiAuthService

logger = logging.getLogger(__name__)
DEFAULT_CALLBACK_PATH = "/api/v1/auth/civitai/callback"


class BrowserTransport(Protocol):
    def begin(self, callback_path: str | None) -> tuple[str, str | None]:
        """Reserve a user login. A path requests its exact loopback callback; None is device flow."""
        ...

    def open(self, flow_id: str, url: str) -> None: ...

    def callback(self, flow_id: str) -> str | None:
        """Return the raw callback query once, or None while waiting."""
        ...

    def end(self, flow_id: str) -> None: ...


def reason_for_callback_error(error: str, description: str) -> AuthErrorReason:
    if error == "access_denied":
        return "denied"
    if error == "invalid_scope":
        return "insufficient_scope"
    if error in ("invalid_client", "unauthorized_client"):
        return "client_unavailable"
    if "redirect_uri" in description:
        return "redirect_mismatch"
    return "failed"


class HostedBrowserLogin:
    def __init__(self, auth: "CivitaiAuthService", transport: BrowserTransport) -> None:
        self.auth = auth
        self.transport = transport
        self._stop = threading.Event()
        self._workers: set[threading.Thread] = set()
        self._lock = threading.Lock()

    def start(self, flow: Flow, return_to: str | None, binding_secret: str | None) -> tuple[AuthStart, str]:
        client = self.auth.require_client()
        path = (client.callback_path or DEFAULT_CALLBACK_PATH) if flow == "browser" else None
        flow_id, redirect = self.transport.begin(path)
        result = None
        secret = None
        try:
            if flow == "browser":
                if not redirect:
                    raise ValidationError("The embedding application did not provide a callback", {"reason": "callback_unsupported"})
                allowed = self.auth.config.redirect_uris
                if allowed and redirect not in allowed:
                    raise ValidationError("The embedding callback is not registered with Civitai", {"reason": "callback_unsupported"})
            result, secret = self.auth.start(redirect, return_to, flow, binding_secret)
            self.transport.open(flow_id, result.authorization_url)
            worker = threading.Thread(target=self._wait, args=(flow_id, result, secret, bool(client.callback_path)), name="hanakura-login", daemon=True)
            with self._lock:
                if self._stop.is_set():
                    raise ValidationError("The login service is stopping")
                self._workers.add(worker)
                worker.start()
        except BaseException:
            if result is not None and secret is not None:
                self.auth.cancel_session(result.session_id, secret)
            self._end(flow_id)
            raise
        return result.model_copy(update={"opened_by_host": True}), secret

    def _wait(self, flow_id: str, result: AuthStart, secret: str, root_callback: bool) -> None:
        try:
            while not self._stop.is_set():
                transaction = self.auth.transactions.get(result.session_id, secret)
                if transaction is None or transaction.finished:
                    break
                if result.flow == "browser":
                    query = self.transport.callback(flow_id)
                    if query is not None:
                        values = parse_qs(query)
                        state = values.get("state", [""])[0]
                        if state != transaction.state:
                            self.auth.transactions.finish(transaction, "failed", "binding", "The authorization response did not match this sign-in.")
                            break
                        error = values.get("error", [""])[0]
                        if error:
                            # Provider text may contain secrets; preserve the classified reason only.
                            reason = reason_for_callback_error(error, values.get("error_description", [""])[0])
                            self.auth.deny(state, secret, reason, "Civitai refused the authorization.")
                        else:
                            self.auth.complete(state, values.get("code", [""])[0], secret, root_callback=root_callback)
                        break
                self._stop.wait(0.25)
        except Exception:  # noqa: BLE001 - a transport or provider failure must release the listener
            transaction = self.auth.transactions.get(result.session_id, secret)
            if transaction is not None and not transaction.finished:
                self.auth.transactions.finish(transaction, "failed", "failed", "The browser sign-in did not finish.")
        finally:
            self._end(flow_id)
            with self._lock:
                self._workers.discard(threading.current_thread())

    def _end(self, flow_id: str) -> None:
        try:
            self.transport.end(flow_id)
        except Exception:  # noqa: BLE001 - a transport or provider failure must release the listener
            logger.warning("Could not release the embedded browser login")

    def close(self) -> None:
        self._stop.set()
        self.auth.transactions.cancel_all()
        with self._lock:
            workers = list(self._workers)
        for worker in workers:
            worker.join(timeout=5)
