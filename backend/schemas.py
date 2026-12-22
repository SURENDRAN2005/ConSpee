"""The sync boundary deliberately accepts summaries, never PCM samples or blobs."""

from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field

Score = Annotated[int, Field(ge=0, le=10)]
Level = Annotated[int, Field(ge=0, le=2)]
Room = Annotated[int, Field(ge=0, le=5)]
Short = Annotated[str, Field(max_length=120)]
Text = Annotated[str, Field(max_length=400)]
Password = Annotated[str, Field(min_length=10, max_length=128)]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Credentials(Model):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class Registration(Credentials):
    name: str = Field(min_length=1, max_length=48, pattern=r"\S")
    password: Password


class Reset(Credentials):
    code: Short
    password: Password


class Preferences(Model):
    auto: bool = False
    large: bool = False
    contrast: bool = False
    motion: bool = False
    quality: Literal["Low", "Balanced", "High"] = "Balanced"
    remember: bool = False
    sync: bool = False
    captions: bool = True


class Profile(Model):
    name: str = Field(min_length=1, max_length=48, pattern=r"\S")
    role: Room | None = None
    goal: Room | None = None
    age: Room | None = None
    focus: Room | None = None
    level: Level | None = None
    profession: Short = ""
    aim: Short = ""
    prefs: Preferences


class Event(Model):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{12,64}$")
    at: int = Field(gt=0, le=9000000000000)


class Stats(Model):
    seconds: float = Field(ge=0, le=61)
    active: float
    gaps: int
    quiet: float
    syllables: int
    rate: int
    tail: float
    total: int
    windows: int = Field(ge=0, le=20)
    failed: bool
    flagged: int
    counts: list[int] = Field(min_length=5, max_length=5)
    scores: list[float] | None = Field(default=None, min_length=5, max_length=5)
    model: Short = "ConSpee EAF + Retrace"
    timeline: list[list[bool] | None] = Field(default_factory=list, max_length=20)
    eventSeconds: None = None


class Speech(Event):
    stats: Stats


class Session(Event):
    room: Room
    level: Level
    buddy: bool = False
    prompt: Text
    duration: int = Field(ge=0, le=86400)
    stats: Stats | None = None
    comfort: Level | None = None
    confidence: Level | None = None
    confidence10: Score | None = None
    anxiety: Score | None = None
    participation: Score | None = None
    avoidance: bool | None = None
    completed: bool
    preference: Literal["pause", "same", "easier", "more"]
    next: Level
    action: Short
    reason: Text
    memory: list[float] | None = Field(default=None, max_length=128)


class Check(Event):
    version: Literal["m2-v1"]
    scenario: Room
    responses: dict[Annotated[str, Field(pattern="^[a-z_]{1,24}$")], Score] = Field(
        max_length=30
    )


class Conversation(Event):
    room: Room
    question: Text
    answer: Text
