import { useState, useEffect, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import { stripCommentedFields } from '../utils/jsonHelper'

// Extracts a usable URL from an embeded_form value (raw URL or iframe HTML snippet)
function getEmbedFormUrl(val) {
  if (!val) return null
  const trimmed = val.trim()
  if (trimmed.startsWith('http')) return trimmed
  const match = trimmed.match(/src=['"]?(https?:\/\/[^'"\s>]+)/i)
  return match ? match[1] : null
}

// Resolves the first registration entry into a normalized link descriptor.
// Precedence matches FutureEvent.jsx's renderRegistrationButton: embeded_form -> internal_url -> external_url
function resolveRegistrationLink(details) {
  const reg = (details?.registrations || [])[0]
  if (!reg) return null

  const buttonText = reg.button_text || 'Register Here'

  const embedUrl = getEmbedFormUrl(reg.embeded_form)
  if (embedUrl) return { type: 'modal', href: embedUrl, buttonText }
  if (reg.internal_url) return { type: 'internal', href: reg.internal_url, buttonText }
  if (reg.external_url) return { type: 'modal', href: reg.external_url, buttonText }
  return null
}

function UpcomingEventBanner() {
  const [images, setImages] = useState([])
  const [headerText, setHeaderText] = useState('Upcoming Events')
  const [currentIndex, setCurrentIndex] = useState(0)
  const [modalUrl, setModalUrl] = useState(null) // external/embed URL for modal iframe
  const timerRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    Promise.all([
      fetch('/data/home-page.json').then((res) => res.json()),
      fetch('/data/upcoming-events.json').then((res) => res.json()),
    ])
      .then(([homeRaw, eventsRaw]) => {
        if (cancelled) return
        const homeData = stripCommentedFields(homeRaw)
        const eventsData = stripCommentedFields(eventsRaw)

        const section = homeData?.body?.upcoming_events || {}
        if (section.header_text) setHeaderText(section.header_text)

        // Build a map of image URL -> registration link by scanning events and sub-events
        const registrationByUrl = new Map()
        ;(eventsData.events || []).forEach((ev) => {
          const evReg = resolveRegistrationLink(ev.details)
          if (ev.banner) registrationByUrl.set(ev.banner, evReg)
          ;(ev.details?.img_urls || []).forEach((url) => {
            if (!registrationByUrl.has(url)) registrationByUrl.set(url, evReg)
          })
          ;(ev.sub_events || []).forEach((sub) => {
            const subReg = resolveRegistrationLink(sub.details)
            if (sub.banner) registrationByUrl.set(sub.banner, subReg)
            ;(sub.details?.img_urls || []).forEach((url) => {
              if (!registrationByUrl.has(url)) registrationByUrl.set(url, subReg)
            })
          })
        })

        const urls = (section.img_urls?.urls || [])
          .filter((url) => typeof url === 'string' && url.trim().length > 0)
          .map((url, i) => ({
            id: `upcoming-${i}`,
            src: url,
            registration: registrationByUrl.get(url) || null,
          }))
        setImages(urls)
      })
      .catch((err) => console.error('Error loading upcoming events:', err))
    return () => { cancelled = true }
  }, [])

  // Lock body scroll when the registration modal is open
  useEffect(() => {
    document.body.style.overflow = modalUrl ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [modalUrl])

  // iOS/iPadOS Safari blocks Apple Pay in cross-origin iframes,
  // so open external URLs in a new tab on those devices (same behavior as FutureEvent.jsx).
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  const handleRegistrationClick = (registration) => (e) => {
    if (!registration || registration.type !== 'modal') return
    e.preventDefault()
    if (isIOS) {
      window.open(registration.href, '_blank')
    } else {
      setModalUrl(registration.href)
    }
  }

  const startAutoplay = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current)
    if (images.length <= 1) return
    timerRef.current = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % images.length)
    }, 5000)
  }, [images.length])

  useEffect(() => {
    startAutoplay()
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [startAutoplay])

  const changeSlide = (delta) => {
    setCurrentIndex((prev) => {
      let next = prev + delta
      if (next >= images.length) next = 0
      if (next < 0) next = images.length - 1
      return next
    })
    startAutoplay()
  }

  const goToSlide = (index) => {
    setCurrentIndex(index)
    startAutoplay()
  }

  if (images.length === 0) return null

  return (
    <section className="upcoming-event-section">
      <div className="container">
        <h2>{headerText}</h2>
        <div className="carousel-container">
          <div className="carousel-wrapper">
            <div className="carousel">
              {images.map((image, index) => {
                const reg = image.registration
                const imgEl = (
                  <img
                    src={image.src}
                    alt={`${headerText} ${index + 1}`}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )

                let content = imgEl
                if (reg && reg.type === 'internal') {
                  content = (
                    <div className="carousel-image-wrap">
                      {imgEl}
                      <Link to={reg.href} className="carousel-reg-btn">
                        <i className="fas fa-clipboard-list"></i> {reg.buttonText}
                      </Link>
                    </div>
                  )
                } else if (reg && reg.type === 'modal') {
                  content = (
                    <div className="carousel-image-wrap">
                      {imgEl}
                      <a
                        href={reg.href}
                        className="carousel-reg-btn"
                        onClick={handleRegistrationClick(reg)}
                      >
                        <i className="fas fa-external-link-alt"></i> {reg.buttonText}
                      </a>
                    </div>
                  )
                }

                return (
                  <div
                    key={image.id}
                    className={`carousel-item fade${index === currentIndex ? ' active' : ''}`}
                  >
                    {content}
                  </div>
                )
              })}
            </div>
            {images.length > 1 && (
              <>
                <button className="carousel-control prev" onClick={() => changeSlide(-1)}>
                  <i className="fas fa-chevron-left"></i>
                </button>
                <button className="carousel-control next" onClick={() => changeSlide(1)}>
                  <i className="fas fa-chevron-right"></i>
                </button>
              </>
            )}
          </div>
          {images.length > 1 && (
            <div className="carousel-indicators">
              {images.map((_, index) => (
                <span
                  key={index}
                  className={`indicator${index === currentIndex ? ' active' : ''}`}
                  onClick={() => goToSlide(index)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Registration modal overlay (shared style with FutureEvent.jsx) */}
      {modalUrl && (
        <div className="embed-modal-overlay" onClick={() => setModalUrl(null)}>
          <div className="embed-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="embed-modal-close"
              onClick={() => setModalUrl(null)}
              type="button"
              aria-label="Close"
            >
              <i className="fas fa-times"></i>
            </button>
            <div className="embed-modal-body">
              <iframe
                src={modalUrl}
                title="Registration"
                allow="payment"
                allowFullScreen
                allowpaymentrequest=""
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

export default UpcomingEventBanner

