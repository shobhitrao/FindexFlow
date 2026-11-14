from __future__ import annotations

import logging
import os
from typing import Optional

from .config import (
    AWS_ACCESS_KEY_ID,
    AWS_ENDPOINT_URL_S3,
    AWS_REGION,
    AWS_SECRET_ACCESS_KEY,
    NEON_STORAGE_BUCKET,
)

logger = logging.getLogger("ragchat.object_storage")

_s3_client = None


def is_object_storage_available() -> bool:
    """Check if Neon Object Storage credentials are fully configured."""
    return bool(
        AWS_ACCESS_KEY_ID
        and AWS_SECRET_ACCESS_KEY
        and AWS_ENDPOINT_URL_S3
        and NEON_STORAGE_BUCKET
    )


def _get_s3_client():
    global _s3_client
    if _s3_client is not None:
        return _s3_client

    if not is_object_storage_available():
        return None

    try:
        import boto3
        from botocore.config import Config

        # Path-style addressing and SigV4 as specified in Neon docs
        cfg = Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            retries={"max_attempts": 3, "mode": "standard"},
        )

        _s3_client = boto3.client(
            "s3",
            endpoint_url=AWS_ENDPOINT_URL_S3,
            aws_access_key_id=AWS_ACCESS_KEY_ID,
            aws_secret_access_key=AWS_SECRET_ACCESS_KEY,
            region_name=AWS_REGION,
            config=cfg,
        )
        return _s3_client
    except Exception as exc:
        logger.warning("Could not initialize S3 client for Neon Object Storage: %s", exc)
        return None


def upload_file_to_storage(
    key: str,
    data: bytes,
    content_type: str = "application/octet-stream",
) -> Optional[str]:
    """Upload binary object to Neon S3 storage bucket. Returns object key if successful."""
    client = _get_s3_client()
    if not client:
        return None

    try:
        client.put_object(
            Bucket=NEON_STORAGE_BUCKET,
            Key=key,
            Body=data,
            ContentType=content_type,
        )
        logger.info("Successfully uploaded object to Neon Object Storage | key=%s", key)
        return key
    except Exception as exc:
        logger.error("Failed to upload object to Neon Object Storage | key=%s | error=%s", key, exc)
        return None


def download_file_from_storage(key: str) -> Optional[bytes]:
    """Download binary object from Neon S3 storage bucket."""
    client = _get_s3_client()
    if not client:
        return None

    try:
        resp = client.get_object(Bucket=NEON_STORAGE_BUCKET, Key=key)
        return resp["Body"].read()
    except Exception as exc:
        logger.error("Failed to download object from Neon Object Storage | key=%s | error=%s", key, exc)
        return None


def delete_file_from_storage(key: str) -> bool:
    """Delete object from Neon S3 storage bucket."""
    client = _get_s3_client()
    if not client:
        return False

    try:
        client.delete_object(Bucket=NEON_STORAGE_BUCKET, Key=key)
        logger.info("Successfully deleted object from Neon Object Storage | key=%s", key)
        return True
    except Exception as exc:
        logger.warning("Failed to delete object from Neon Object Storage | key=%s | error=%s", key, exc)
        return False

