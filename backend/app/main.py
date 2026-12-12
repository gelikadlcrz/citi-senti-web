from fastapi import FastAPI

from app.routers.analysis import router as analysis_router
from app.routers.admin_auth import router as admin_auth_router
from app.routers.admin_accounts import router as admin_accounts_router
from app.routers.admin_reporting import router as admin_reporting_router
from app.routers.admin_feedback import router as admin_feedback_router
from app.routers.admin_comparison import router as admin_comparison_router
from app.routers.share_feedback import router as share_feedback_router
from app.routers.manage_feedback import router as manage_feedback_router
from app.routers.insights import router as insights_router

app = FastAPI(
    title="CITI-Senti API",
    version="0.1.0",
    description="Backend API for the CITI-Senti web application.",
)

app.include_router(analysis_router)
app.include_router(admin_auth_router)
app.include_router(admin_accounts_router)
app.include_router(admin_reporting_router)
app.include_router(admin_feedback_router)
app.include_router(admin_comparison_router)
app.include_router(share_feedback_router)
app.include_router(manage_feedback_router)
app.include_router(insights_router)

@app.get("/api/v1/health", tags=["Health"])
def health_check() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "citi-senti-api",
    }
