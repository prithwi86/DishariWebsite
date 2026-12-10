import { useEffect, useState } from 'react'

/** True when the signed-in user is not on the web-admin.json allowlist (an empty/missing list allows everyone). */
export function useAdminAccessDenied(user) {
  const [denied, setDenied] = useState(false)

  useEffect(() => {
    if (!user) return
    fetch('/data/web-admin.json')
      .then((r) => (r.ok ? r.json() : { emails: [] }))
      .then((al) => {
        const emails = (al.emails || []).map((e) => e.toLowerCase())
        if (emails.length && !emails.includes(user.email.toLowerCase())) setDenied(true)
      })
      .catch(() => {})
  }, [user])

  return denied
}
