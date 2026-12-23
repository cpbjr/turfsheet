import { useState } from 'react';
import type { ReactNode } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { SettingsProvider } from './contexts/SettingsContext';
import { AuthProvider } from './contexts/AuthContext';
import AuthGate from './components/AuthGate';
import { Sidebar, Header, RightPanel } from './components/layout';
import DashboardPage from './pages/DashboardPage';
import ClassicDashboard from './pages/ClassicDashboard';
import JobsPage from './pages/JobsPage';
import StaffPage from './pages/StaffPage';
import Settings from './pages/Settings';
import ProjectsPage from './pages/ProjectsPage';
import EquipmentPage from './pages/EquipmentPage';
import CalendarPage from './pages/CalendarPage';
import PesticidePage from './pages/PesticidePage';
import IrrigationPage from './pages/IrrigationPage';
import MaintenancePage from './pages/MaintenancePage';
import MapsPage from './pages/MapsPage';
import PinsPage from './pages/PinsPage';
import DocsPage from './pages/DocsPage';
import LearningPage from './pages/LearningPage';
import LogoutPage from './pages/LogoutPage';
import Modal from './components/ui/Modal';
import JobForm from './components/jobs/JobForm';
import type { JobFormData } from './components/jobs/JobForm';

/**
 * The path each page id lives at. Keyed by the same ids the sidebar uses and the
 * course config validates, so the nav, the router and the allowlist cannot drift.
 */
const PAGE_PATHS: Record<string, string> = {
  dashboard: '/',
  calendar: '/calendar',
  staff: '/staff',
  jobs: '/jobs',
  equipment: '/equipment',
  pesticide: '/pesticide',
  irrigation: '/irrigation',
  maintenance: '/maintenance',
  projects: '/projects',
  maps: '/maps',
  pins: '/pins',
  docs: '/docs',
  training: '/training',
  settings: '/settings',
};

interface AppProps {
  /** The pages this deploy shows, in the order it wants them. Absent or empty means every page. */
  pages?: string[];
}

function App({ pages }: AppProps) {
  const [isAddJobModalOpen, setIsAddJobModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isDailyBoardOpen, setIsDailyBoardOpen] = useState(false);

  const handleCreateJob = (data: JobFormData) => {
    console.log('New Job Data:', data);
    // Future: Logic to save job to state/backend
    setIsAddJobModalOpen(false);
  };

  // Duplicates would collide on both the route key and the react element key,
  // so the allowlist is read as a set that remembers its first-seen order.
  const allowedPages = [...new Set(pages ?? [])];
  const restricted = allowedPages.length > 0;
  const firstPath = restricted ? PAGE_PATHS[allowedPages[0]] ?? '/' : '/';

  const pageElements: Record<string, ReactNode> = {
    dashboard: <DashboardPage />,
    calendar: <CalendarPage />,
    staff: <StaffPage />,
    jobs: <JobsPage />,
    equipment: <EquipmentPage />,
    pesticide: <PesticidePage />,
    irrigation: <IrrigationPage />,
    maintenance: <MaintenancePage />,
    projects: <ProjectsPage />,
    maps: <MapsPage />,
    pins: <PinsPage />,
    docs: <DocsPage />,
    training: <LearningPage />,
    settings: <Settings />,
  };

  return (
    <AuthProvider>
      <SettingsProvider>
        <AuthGate>
          <div className="flex h-screen w-screen overflow-hidden bg-dashboard-bg text-text-primary">
            {/* Sidebar Navigation */}
            <Sidebar
              isOpen={isMobileMenuOpen}
              onClose={() => setIsMobileMenuOpen(false)}
              allowedPages={pages}
            />

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col overflow-hidden w-full relative">
              {/* Header */}
              <Header 
                onMenuClick={() => setIsMobileMenuOpen(true)} 
                onDailyBoardClick={() => setIsDailyBoardOpen(true)} 
              />

              {/* Dashboard Grid */}
              <div className="flex flex-1 overflow-hidden relative">
                {/* Task Board - Center */}
                <section className="flex-1 p-4 md:p-6 lg:p-8 overflow-y-auto min-w-0">
                  <Routes>
                    {restricted ? (
                      <>
                        {/* Only the allowed pages, plus a way out. */}
                        {allowedPages
                          .filter((id) => id !== 'dashboard')
                          .map((id) => (
                            <Route
                              key={id}
                              path={PAGE_PATHS[id]}
                              element={pageElements[id]}
                            />
                          ))}
                        {/* Dashboard lives at '/'. It renders only when it is the first
                            allowed id; otherwise '/' falls through to the redirect below. */}
                        {allowedPages[0] === 'dashboard' && (
                          <Route path="/" element={pageElements.dashboard} />
                        )}
                        <Route path="/logout" element={<LogoutPage />} />
                        {/* A hidden path (or '/' when dashboard is not first) lands on the first allowed page. */}
                        <Route path="*" element={<Navigate to={firstPath} replace />} />
                      </>
                    ) : (
                      <>
                        <Route
                          path="/"
                          element={<DashboardPage />}
                        />
                        <Route
                          path="/whiteboard"
                          element={<DashboardPage />}
                        />
                        <Route
                          path="/classic"
                          element={<ClassicDashboard onCreateJob={() => setIsAddJobModalOpen(true)} />}
                        />
                        <Route path="/jobs" element={<JobsPage />} />
                        <Route path="/staff" element={<StaffPage />} />
                        <Route path="/projects" element={<ProjectsPage />} />
                        <Route path="/equipment" element={<EquipmentPage />} />
                        <Route path="/calendar" element={<CalendarPage />} />
                        <Route path="/pesticide" element={<PesticidePage />} />
                        <Route path="/irrigation" element={<IrrigationPage />} />
                        <Route path="/maintenance" element={<MaintenancePage />} />
                        <Route path="/maps" element={<MapsPage />} />
                        <Route path="/pins" element={<PinsPage />} />
                        <Route path="/docs" element={<DocsPage />} />
                        <Route path="/training" element={<LearningPage />} />
                        <Route path="/settings" element={<Settings />} />
                        <Route path="/logout" element={<LogoutPage />} />
                        {/* Fallback to Dashboard */}
                        <Route
                          path="*"
                          element={<DashboardPage />}
                        />
                      </>
                    )}
                  </Routes>
                </section>

                {/* Right Panel */}
                <RightPanel isOpen={isDailyBoardOpen} onClose={() => setIsDailyBoardOpen(false)} />
              </div>
            </main>

            <Modal
              isOpen={isAddJobModalOpen}
              onClose={() => setIsAddJobModalOpen(false)}
              title="Create New Job"
            >
              <JobForm
                onSubmit={handleCreateJob}
                onCancel={() => setIsAddJobModalOpen(false)}
              />
            </Modal>
          </div>
        </AuthGate>
      </SettingsProvider>
    </AuthProvider>
  );
}

export default App;
