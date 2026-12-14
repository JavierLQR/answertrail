import { readCookie, REFRESH_COOKIE } from '@answertrail/auth';
import { GoogleLoginBody, type TokenResponse } from '@answertrail/contracts';
import { HttpError } from '@answertrail/lambda';
import { ZodPipe } from '@answertrail/lambda/nest';
import { Body, Controller, Header, Headers, HttpCode, Post, Res } from '@nestjs/common';

import { exchangeKey } from '../domain/keys';
import { loginWithGoogle } from '../domain/login';
import { logout as endSession } from '../domain/logout';
import { refreshSession } from '../domain/refresh';
import { clearedCookies, sessionCookies } from './cookies';
import { getDeps } from './deps';

/** Lo único que necesitamos de la respuesta de Express: poner las cookies. */
type CookieResponse = { setHeader(name: 'Set-Cookie', value: string[]): unknown };

/**
 * Entrar, renovar y cerrar la sesión de una persona (204, con la sesión en cookies), y el canje de
 * la llave de un sistema por un JWT (POST /auth/token, en el cuerpo: los sistemas no usan cookies).
 */
@Controller('auth')
export class AuthController {
  @Post('google')
  @HttpCode(204)
  async google(
    @Body(new ZodPipe(GoogleLoginBody)) body: GoogleLoginBody,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<void> {
    const deps = await getDeps();
    const session = await loginWithGoogle(body.idToken, deps);
    res.setHeader('Set-Cookie', sessionCookies(session, deps.cookieOptions));
  }

  @Post('refresh')
  @HttpCode(204)
  async refresh(
    @Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<void> {
    const deps = await getDeps();
    try {
      const session = await refreshSession(readCookie(cookie, REFRESH_COOKIE), deps);
      res.setHeader('Set-Cookie', sessionCookies(session, deps.cookieOptions));
    } catch (error) {
      // Solo se borran las cookies si el usuario ya no está en la empresa. Un refresh inválido
      // puede ser de otra pestaña que acaba de renovar la sesión: si se borraran aquí, se llevarían
      // por delante las cookies nuevas que esa pestaña acaba de recibir (se comparten).
      if (error instanceof HttpError && error.code === 'user-removed') {
        res.setHeader('Set-Cookie', clearedCookies(deps.cookieOptions));
      }
      throw error;
    }
  }

  @Post('token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async token(@Headers('x-api-key') apiKey: string | undefined): Promise<TokenResponse> {
    return exchangeKey(apiKey, await getDeps());
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<void> {
    const deps = await getDeps();
    await endSession(readCookie(cookie, REFRESH_COOKIE), deps);
    res.setHeader('Set-Cookie', clearedCookies(deps.cookieOptions));
  }
}
