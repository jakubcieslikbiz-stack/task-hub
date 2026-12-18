import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { PrivacyProvider } from './context/PrivacyContext.tsx'
import { PomodoroProvider } from './context/PomodoroContext.tsx'
import { ClientReviewPublicView } from './components/ClientReviewPublicView.tsx'
import { ClientUploadPublicView } from './components/ClientUploadPublicView.tsx'
import { PublicPortfolioRoute } from './components/PublicPortfolioRoute.tsx'
import { getReviewTokenFromLocation } from './lib/clientReview.ts'
import { getUploadTokenFromLocation } from './lib/clientUpload.ts'

const reviewToken = getReviewTokenFromLocation();
const uploadToken = getUploadTokenFromLocation();

const isPublicPortfolio =
  typeof window !== 'undefined' &&
  (window.location.pathname.toLowerCase().includes('/portfolio') ||
    window.location.search.toLowerCase().includes('portfolio') ||
    window.location.hash.toLowerCase().includes('portfolio'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {reviewToken ? (
      <ErrorBoundary fallbackMessage="Wystąpił błąd podczas ładowania podglądu projektu">
        <ClientReviewPublicView token={reviewToken} />
      </ErrorBoundary>
    ) : uploadToken ? (
      <ErrorBoundary fallbackMessage="Wystąpił błąd podczas ładowania strefy materiałów">
        <ClientUploadPublicView token={uploadToken} />
      </ErrorBoundary>
    ) : isPublicPortfolio ? (
      <ErrorBoundary fallbackMessage="Wystąpił błąd podczas ładowania portfolio">
        <PublicPortfolioRoute />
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
