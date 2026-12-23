from pydantic import BaseModel, EmailStr, Field

NewPassword = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshRequest(BaseModel):
    refresh_token: str = Field(max_length=2048)


class EmailRequest(BaseModel):
    email: EmailStr


class TokenRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)


class ResetPasswordRequest(TokenRequest):
    new_password: str = NewPassword


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = NewPassword


class DeleteAccountRequest(BaseModel):
    password: str = Field(max_length=128)


class StatusMessage(BaseModel):
    detail: str
