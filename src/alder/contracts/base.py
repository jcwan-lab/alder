"""Shared wire types. Path syntax is independent of filesystem policy."""

from pathlib import PureWindowsPath
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints


class Contract(BaseModel):
    model_config = ConfigDict(
        extra="forbid", frozen=True, revalidate_instances="always", allow_inf_nan=False
    )


def relative_path(value: str) -> str:
    if (
        not value
        or "\\" in value
        or "\x00" in value
        or PureWindowsPath(value).drive
        or any(part in ("", ".", "..") for part in value.split("/"))
    ):
        raise ValueError("Expected a canonical relative POSIX path")
    return value


RelPath = Annotated[str, AfterValidator(relative_path)]
Text = Annotated[str, StringConstraints(min_length=1, pattern=r"\S")]
Sha256 = Annotated[str, StringConstraints(pattern=r"^[a-fA-F0-9]{64}$"), AfterValidator(str.lower)]
Count = Annotated[int, Field(strict=True, ge=0)]
Positive = Annotated[int, Field(strict=True, gt=0)]
Ratio = Annotated[float, Field(strict=True, ge=0, le=1)]
