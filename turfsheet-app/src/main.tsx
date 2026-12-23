import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import { parseCourseConfig } from './lib/courseConfig'
import { initSupabase } from './lib/supabase'
import type { CourseConfig } from './lib/courseConfig'

const rootElement = document.getElementById('root')!

/**
 * A plain error page, mounted on its own. Nothing else renders when the course
 * config is missing or malformed, so a half-started app can never talk to the
 * wrong database.
 */
function renderConfigError(message: string) {
  rootElement.replaceChildren()

  const page = document.createElement('div')
  page.setAttribute(
    'style',
    'font-family: system-ui, -apple-system, Segoe UI, sans-serif; max-width: 44rem; margin: 4rem auto; padding: 0 1.5rem; line-height: 1.5; color: #1f2937;'
  )

  const heading = document.createElement('h1')
  heading.setAttribute('style', 'font-size: 1.5rem; margin-bottom: 0.75rem;')
  heading.textContent = 'TurfSheet cannot start'

  const problem = document.createElement('p')
  problem.textContent = message

  const hint = document.createElement('p')
  hint.setAttribute('style', 'color: #4b5563; font-size: 0.9rem;')
  hint.textContent =
    'Ask whoever deploys this course for the course-config.json file that belongs beside index.html. public/course-config.example.json shows the shape.'

  page.append(heading, problem, hint)
  rootElement.appendChild(page)
}

async function loadConfig(): Promise<CourseConfig> {
  let response: Response
  try {
    response = await fetch(`${import.meta.env.BASE_URL}course-config.json`, {
      cache: 'no-store',
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`course-config.json could not be fetched (${reason}). It must sit beside index.html.`)
  }

  if (!response.ok) {
    throw new Error(
      `course-config.json could not be loaded (HTTP ${response.status}). It must sit beside index.html.`
    )
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error('course-config.json is not valid JSON. Check the file beside index.html.')
  }

  return parseCourseConfig(body)
}

async function start() {
  let config: CourseConfig
  try {
    config = await loadConfig()
  } catch (error) {
    renderConfigError(
      error instanceof Error ? error.message : 'course-config.json could not be loaded.'
    )
    return
  }

  initSupabase(config)

  // Imported only after the client exists, so no module touches `supabase`
  // before the config has been validated.
  const { default: App } = await import('./App.tsx')

  createRoot(rootElement).render(
    <StrictMode>
      <BrowserRouter basename="/turfsheet">
        <App pages={config.pages} />
      </BrowserRouter>
    </StrictMode>,
  )
}

start()
