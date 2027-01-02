import { ApiProperty } from '@nestjs/swagger'
import {
  Equals,
  IsBoolean,
  IsDefined,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator'

import { USER_FIELD_LIMITS } from '../../core/auth/auth.dto.js'

// The app's ValidationPipe uses `skipMissingProperties`, so a required field needs @IsDefined: without it a missing
// field passes and the handler fails later with a 500

export class UserActivateOtpDto {
  @IsDefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(USER_FIELD_LIMITS.otp)
  @ApiProperty({ type: String })
  code: string
}

export class UserDeactivateOtpDto {
  @IsDefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(USER_FIELD_LIMITS.password)
  @ApiProperty({ type: String })
  password: string
}

export class UserDto {
  @IsNumber()
  @ApiProperty({ readOnly: true, type: Number })
  id?: number

  @IsString()
  @IsNotEmpty()
  @IsDefined()
  @MaxLength(USER_FIELD_LIMITS.name)
  @ApiProperty({ type: String })
  name: string

  @IsString()
  @IsNotEmpty()
  @IsDefined()
  @MaxLength(USER_FIELD_LIMITS.name)
  @ApiProperty({ type: String })
  username: string

  @ApiProperty({ type: Boolean })
  @IsBoolean()
  admin: boolean

  @IsString()
  @IsOptional()
  @MaxLength(USER_FIELD_LIMITS.password)
  @ApiProperty({ writeOnly: true, type: String })
  password?: string

  /**
   * Keep this user signed in on a device until they sign out themselves, their password changes or an admin turns
   * this off: for wall tablets and other shared screens nobody is there to sign back in to.
   */
  @IsBoolean()
  @IsOptional()
  @ApiProperty({ type: Boolean, required: false })
  sessionNeverExpires?: boolean

  @Equals(undefined)
  hashedPassword?: string

  @Equals(undefined)
  salt?: string

  @Equals(undefined)
  passwordIterations?: number

  @Equals(undefined)
  sessionVersion?: number

  @Equals(undefined)
  otpSecret?: string

  @Equals(undefined)
  @ApiProperty({ readOnly: true, type: Boolean })
  otpActive?: boolean

  @Equals(undefined)
  otpLegacySecret?: boolean
}

/**
 * A user as the users file (`auth.json`) holds it. `UserDto` is also the body
 * of a request, where the server fills these three in, so there they are
 * optional. `addUser()` is the only code that makes a record, and it sets all
 * three.
 */
export type StoredUser = UserDto & Required<Pick<UserDto, 'hashedPassword' | 'id' | 'salt'>>

export class UserUpdatePasswordDto {
  @IsDefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(USER_FIELD_LIMITS.password)
  @ApiProperty({ type: String })
  currentPassword: string

  @IsDefined()
  @IsString()
  @IsNotEmpty()
  @MaxLength(USER_FIELD_LIMITS.password)
  @ApiProperty({ type: String })
  newPassword: string
}
