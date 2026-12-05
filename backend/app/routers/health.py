from fastapi import APIRouter, Request

from ..config import TRD_ENV, settings
from ..moomoo_client import MoomooError
from ..schemas import Health

router = APIRouter()


@router.get("/health", response_model=Health)
def health(request: Request) -> Health:
    client = request.app.state.client
    try:
        client.global_state()
        connected = True
    except MoomooError:
        connected = False
    return Health(
        status="ok",
        trd_env=TRD_ENV,
        paper_acc_id=str(client.paper_acc_id),
        real_acc_id=str(client.real_acc_id) if client.real_acc_id is not None else None,
        real_readonly=True,
        opend_connected=connected,
        demo=settings.demo_mode,
        security_firm=settings.security_firm,
        market=settings.trd_market,
        base_currency="USD",
        usd_sgd_rate=settings.usd_sgd_rate,
    )
