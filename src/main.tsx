import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { PrivacyProvider } from './context/PrivacyContext.tsx'
import { PomodoroProvider } from './context/PomodoroContext.tsx'
import { ClientReviewPublicView } from './components/ClientReviewPublicView.tsx'
import { getReviewTokenFromLocation } from './lib/clientReview.ts'

const reviewToken = getReviewTokenFromLocation();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {reviewToken ? (
      <ErrorBoundary fallbackMessage="Wystąpił błąd podczas ładowania podglądu projektu">
        <ClientReviewPublicView token={reviewToken} />
      </ErrorBoundary>
    ) : (
      <ErrorBoundary fallbackMessage="Wystąpił nieoczekiwany błąd w aplikacji">
        <PrivacyProvider>
          <PomodoroProvider>
            <App />
          </PomodoroProvider>
        </PrivacyProvider>
      </ErrorBoundary>
    )}
  </StrictMode>,
)
