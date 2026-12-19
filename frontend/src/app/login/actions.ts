'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { normalizeIndianPhoneNumber } from '@/utils/phone'
import { getSafeAuthErrorMessage } from '@/lib/errorMessages'
import { isValidEmail, sanitizePlainText } from '@/lib/inputValidation'
import { checkUniqueEmailAndPhone } from '@/lib/uniqueAccountCheck'

export async function login(formData: FormData) {
  const email = ((formData.get('email') as string) || '').trim().toLowerCase()
  const password = (formData.get('password') as string) || ''

  if (!isValidEmail(email) || !password || password.length > 128) {
    redirect(`/login?message=${encodeURIComponent('Please enter a valid email and password.')}`)
  }

  const supabase = await createClient()

  const { error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    const safeMsg = getSafeAuthErrorMessage(
      error,
      'Could not sign in right now. Please check your credentials and try again.',
      'login'
    )
    redirect(`/login?message=${encodeURIComponent(safeMsg)}`)
  }

  revalidatePath('/', 'layout')
  redirect('/')
}

export async function signup(formData: FormData) {
  const supabase = await createClient()

  const email = ((formData.get('email') as string) || '').trim().toLowerCase()
  const password = (formData.get('password') as string) || ''
  const name = sanitizePlainText(formData.get('name'), 100)
  const phone_raw = (formData.get('phone_number') as string) || ''

  if (!isValidEmail(email)) {
    redirect(`/login?mode=signup&message=${encodeURIComponent('Please enter a valid email address.')}`)
  }
  if (!password || password.length < 8 || password.length > 128) {
    redirect(`/login?mode=signup&message=${encodeURIComponent('Password must be between 8 and 128 characters.')}`)
  }

  // Phone Validation and Normalization
  const phoneResult = normalizeIndianPhoneNumber(phone_raw)
  if (!phoneResult.valid) {
    redirect(`/login?mode=signup&message=${encodeURIComponent(phoneResult.error || 'Invalid phone number')}`)
  }
  const phone_number = phoneResult.normalized

  if (!name || name.length < 2) {
    redirect('/login?mode=signup&message=Name is required and must be at least 2 characters')
  }

  // Enforce unique email and phone number before creating an auth account
  const { emailTaken, phoneTaken } = await checkUniqueEmailAndPhone({
    email,
    phoneNumber: phone_number,
  })
  if (emailTaken) {
    redirect(
      `/login?mode=signup&message=${encodeURIComponent(
        'An account with this email already exists. Please log in instead.'
      )}`
    )
  }
  if (phoneTaken) {
    redirect(
      `/login?mode=signup&message=${encodeURIComponent(
        'This phone number is already registered with another account. Please use a different number or log in.'
      )}`
    )
  }

  const data = {
    email,
    password,
    options: {
      data: {
        name: name.trim(),
        phone_number: phone_number,
      }
    }
  }

  const { data: authData, error } = await supabase.auth.signUp(data)

  if (error) {
    const safeMsg = getSafeAuthErrorMessage(
      error,
      'Could not create your account right now. Please try again.',
      'signup'
    )
    redirect(`/login?mode=signup&message=${encodeURIComponent(safeMsg)}`)
  }

  // Supabase returns an obfuscated user with empty identities when email already exists
  if (authData.user && Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
    redirect(
      `/login?mode=signup&message=${encodeURIComponent(
        'An account with this email already exists. Please log in instead.'
      )}`
    )
  }

  // If session is null after signup, email verification is required
  if (authData.user && !authData.session) {
    redirect('/login?message=Account created! Please check your email inbox (and spam folder) to verify your account before logging in.')
  }

  // Note: auth trigger handles public.users insertion securely.

  revalidatePath('/', 'layout')
  redirect('/')
}
