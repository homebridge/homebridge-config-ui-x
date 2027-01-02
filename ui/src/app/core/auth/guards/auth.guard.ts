import { inject } from '@angular/core'
import { CanActivateFn, Router } from '@angular/router'
import { TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { firstValueFrom } from 'rxjs'

import { AuthHelperService } from '@/app/core/auth/auth-helper.service'
import { AuthService } from '@/app/core/auth/auth.service'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'

export const authGuard: CanActivateFn = async (_next, state) => {
  const $auth = inject(AuthService)
  const $errors = inject(HttpErrorService)
  const $authHelper = inject(AuthHelperService)
  const $router = inject(Router)
  const $settings = inject(SettingsService)
  const $toastr = inject(ToastrService)
  const $translate = inject(TranslateService)

  // Ensure app settings are loaded
  if (!$settings.settingsLoaded) {
    await firstValueFrom($settings.onSettingsLoaded)
  }

  // Wait for bootstrap loadToken() so a fast first navigation does not make
  // authentication decisions before the stored token has been validated.
  await $auth.tokenReady

  // Fresh install: short-circuit straight to the setup wizard instead of
  // bouncing through /login first
  if ($settings.env.setupWizardComplete === false) {
    await $router.navigate(['/setup'])
    return false
  }

  // If not using form auth, get a token automatically
  if ($settings.formAuth === false) {
    try {
      await $auth.noauth()
    } catch (error: any) {
      // The server gives no token under a host name it does not know (a name from the internet that is not set
      // as the proxy host). Its message says what to do: without it the page would only stay blank. The message
      // is all there is on the page, so it has no close button and a click does not take it away
      if (error?.status === 403 && typeof error.error?.message === 'string') {
        $toastr.error($errors.toToastMessage(error), $translate.instant('toast.title_error'), {
          disableTimeOut: true,
          tapToDismiss: false,
          closeButton: false,
        })
        return false
      }
      throw error
    }
    return true
  }

  // Check authentication status
  if (await $authHelper.isAuthenticated()) {
    // Refresh token if needed on navigation
    await $auth.checkAndRefreshIfNeeded()
    return true
  }

  // Not authenticated - redirect to login page
  window.sessionStorage.setItem('target_route', state.url)
  await $router.navigate(['/login'])
  return false
}
