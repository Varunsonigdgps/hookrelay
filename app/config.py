"""Application settings, read from environment variables (or a .env file)."""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://hookrelay:hookrelay@localhost:5432/hookrelay"
    redis_url: str = "redis://localhost:6379/0"

    # Key required in the X-API-Key header for every admin endpoint.
    admin_api_key: str = "change-me"

    # Delivery behaviour
    max_attempts: int = 6              # after this many failed attempts a delivery goes to the dead-letter queue
    backoff_base_seconds: float = 1.0  # retry delays: 1s, 2s, 4s, 8s, ...
    backoff_max_seconds: float = 300.0
    delivery_timeout_seconds: float = 10.0
    lease_seconds: int = 30            # how long a worker may hold a delivery before it is considered crashed
    stuck_pending_seconds: int = 60    # pending deliveries older than this with nothing queued are re-queued

    # Worker
    worker_threads: int = 4
    reaper_interval_seconds: int = 15


settings = Settings()
