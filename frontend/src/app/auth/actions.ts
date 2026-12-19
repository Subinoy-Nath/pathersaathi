'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { getSafeAuthErrorMessage } from '@/lib/errorMessages'
import { isValidEmail } from '@/lib/inputValidation'

async function getBaseUrl(): Promise<string> {
  const headerList = await headers()
  const host = headerList.get('x-forwarded-host') || headerList.get('host')
  const proto = headerList.get('x-forwarded-proto') || (process.env.NODE_ENV === 'production' ? 'https' : 'http')
  if (host) {
    return `${proto}://${host}`
  }
  return process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
}

export async function logout() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  
  revalidatePath('/', 'layout')
  redirect('/')
}

export async function requestPasswordReset(formData: FormData): Promise<{ success: boolean; error?: string; email?: string }> {
  const email = (formData.get('email') as string)?.trim().toLowerCase()

  if (!isValidEmail(email)) {
    return { success: false, error: 'Please enter a valid email address.' }
  }

  try {
    const supabase = await createClient()
    const baseUrl = await getBaseUrl()
    const redirectTo = `${baseUrl}/auth/callback?next=/reset-password`

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
    })

    if (error) {
      return {
        success: false,
        error: getSafeAuthErrorMessage(
          error,
          'Could not send password reset email. Please try again.',
          'requestPasswordReset'
        ),
      }
    }

    return { success: true, email }
  } catch (err: unknown) {
    return {
      success: false,
      error: getSafeAuthErrorMessage(
        err,
        'An unexpected error occurred. Please try again.',
        'requestPasswordReset:catch'
      ),
    }
  }
}

export async function completePasswordReset(formData: FormData): Promise<{ success: boolean; error?: string }> {
  const password = formData.get('password') as string
  const confirmPassword = formData.get('confirm_password') as string

  if (!password || password.length < 8 || password.length > 128) {
    return { success: false, error: 'Password must be between 8 and 128 characters long.' }
  }

  if (password !== confirmPassword) {
    return { success: false, error: 'Passwords do not match.' }
  }

  try {
    const supabase = await createClient()
    const { error } = await supabase.auth.updateUser({ password })

    if (error) {
      return {
        success: false,
        error: getSafeAuthErrorMessage(
          error,
          'Failed to update password. Please try again.',
          'completePasswordReset'
        ),
      }
    }

    revalidatePath('/', 'layout')
    return { success: true }
  } catch (err: unknown) {
    return {
      success: false,
      error: getSafeAuthErrorMessage(
        err,
        'Failed to update password. Please try again.',
        'completePasswordReset:catch'
      ),
    }
  }
}

export async function sendMagicLink(formData: FormData): Promise<{ success: boolean; error?: string; email?: string }> {
  const email = (formData.get('email') as string)?.trim().toLowerCase()

  if (!isValidEmail(email)) {
    return { success: false, error: 'Please enter a valid email address.' }
  }

  try {
    const supabase = await createClient()
    const baseUrl = await getBaseUrl()
    const emailRedirectTo = `${baseUrl}/auth/callback?next=/`

    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo,
      },
    })

    if (error) {
      return {
        success: false,
        error: getSafeAuthErrorMessage(
          error,
          'Could not send login link right now. Please try again.',
          'sendMagicLink'
        ),
      }
    }

    return { success: true, email }
  } catch (err: unknown) {
    return {
      success: false,
      error: getSafeAuthErrorMessage(
        err,
        'An unexpected error occurred. Please try again.',
        'sendMagicLink:catch'
      ),
    }
  }
}
