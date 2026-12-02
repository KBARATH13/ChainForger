import { useState, useEffect, useRef } from 'react';
import LandingPage from './views/LandingPage';
import AuthView from './views/AuthView';
import Navbar from './components/Navbar';
import ActiveNetworksView from './views/ActiveNetworksView';
import NetworkConfigView from './views/NetworkConfigView';
import TeamModal from './components/Teams/TeamModal';
import AdminDirectory from './components/Teams/AdminDirectory';
import ProfileView from './views/ProfileView';
import { fetchActiveNetworks } from './services/networkService';
import { getAuthRole, getAuthTier, getAuthPermissions, getAuthToken, setAuthToken } from './services/client';
import './App.css';

/**
 * App-level routing (no react-router needed).
 *
 * Pages:
 *   'home'      – LandingPage (everyone sees this first)
 *   'auth'      – Login / Register screen
 *   'dashboard' – Protected dashboard (Active Networks + Deploy)
 */
export default function App() {
  const [page, setPage] = useState(() => {
    const token = getAuthToken();
    const saved = localStorage.getItem('cfg_current_page');
    if (token) {
      return saved === 'home' ? 'home' : 'dashboard';
    }
    return saved === 'auth' ? 'auth' : 'home';
  });

  const [activeTab, setActiveTab] = useState(() => {
    return localStorage.getItem('cfg_current_tab') || 'active';
  });

  const [networks, setNetworks] = useState([]);
  const [deploymentInProgress, setDeploymentInProgress] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [isLoggedIn, setIsLoggedIn] = useState(!!getAuthToken());
  const [userRole, setUserRole] = useState(getAuthRole());
  const [userTier, setUserTier] = useState(getAuthTier());
  const [userPermissions, setUserPermissions] = useState(getAuthPermissions());
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [isAdminDirectoryOpen, setIsAdminDirectoryOpen] = useState(false);
  const networkLoadState = useRef({ inFlight: false, pending: false });

  const navigatePage = (newPage) => {
    setPage(newPage);
    localStorage.setItem('cfg_current_page', newPage);
  };

  const navigateTab = (newTab) => {
    setActiveTab(newTab);
    localStorage.setItem('cfg_current_tab', newTab);
  };

  /* ── On mount: ensure auth state matches storage ── */
  useEffect(() => {
    const handleUnauthorized = () => {
      setIsLoggedIn(false);
      setUserRole(null);
      setUserTier(null);
      setUserPermissions(null);
      setNetworks([]);
      navigatePage('auth');
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, []);

  /* ── Poll networks every 4 s when on the dashboard ── */
  const loadNetworks = async () => {
    const loadState = networkLoadState.current;
    if (loadState.inFlight) {
      loadState.pending = true;
      return;
    }

    loadState.inFlight = true;
    setLoading(true);
    try {
      const data = await fetchActiveNetworks(true);
      if (!loadState.pending) {
        setNetworks(data);
        setError(null);
      }
    } catch (err) {
      if (!loadState.pending) {
        setError(err.message || 'Cannot connect to ChainForger backend');
      }
    } finally {
      loadState.inFlight = false;
      if (loadState.pending) {
        loadState.pending = false;
        void loadNetworks();
      } else {
        setLoading(false);
      }
    }
  };
  const loadNetworksRef = useRef(loadNetworks);
  useEffect(() => {
    loadNetworksRef.current = loadNetworks;
  });

  useEffect(() => {
    if (page !== 'dashboard' || activeTab === 'profile') return;
    const refreshNetworks = () => loadNetworksRef.current();
    const initialLoad = setTimeout(refreshNetworks, 0);
    const interval = setInterval(refreshNetworks, 4000);
    return () => {
      clearTimeout(initialLoad);
      clearInterval(interval);
    };
  }, [page, activeTab]);

  /* ── Auth callbacks ── */
  const handleAuthSuccess = (token, user) => {
    setAuthToken(token);
    setUserRole(user?.role || getAuthRole());
    setUserTier(user?.tier || getAuthTier());
    setUserPermissions(user?.permissions || getAuthPermissions());
    setIsLoggedIn(true);
    navigateTab('active');
    navigatePage('dashboard');
  };

  const handleDashboardNavigation = (tab) => {
    navigateTab(tab);
    navigatePage('dashboard');
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUserRole(null);
    setUserTier(null);
    setUserPermissions(null);
    setIsLoggedIn(false);
    navigateTab('active');
    navigatePage('home');
    setNetworks([]);
  };

  /* ── Page router ── */
  if (page === 'auth') {
    return (
      <AuthView
        onSuccess={handleAuthSuccess}
        onRegisterSuccess={handleAuthSuccess}
        onBack={() => navigatePage('home')}
      />
    );
  }

  if (page === 'dashboard') {
    return (
      <div className="app-container">
        <Navbar
          activeTab={activeTab}
          setActiveTab={handleDashboardNavigation}
          activeCount={networks.filter((network) => network.status !== 'starting').length}
          userRole={userRole}
          userTier={userTier}
          userPermissions={userPermissions}
          onHome={() => navigatePage('home')}
          onOpenTeam={userRole !== 'admin' && userTier !== 'tier1_admin'
            ? () => setIsTeamModalOpen(true)
            : undefined}
          onOpenDirectory={userRole === 'admin' || userTier === 'tier1_admin'
            ? () => setIsAdminDirectoryOpen(true)
            : undefined}
          onLogout={handleLogout}
          deploymentInProgress={deploymentInProgress}
        />
        <main className="main-content">
          {activeTab === 'profile' ? (
            <ProfileView />
          ) : activeTab === 'active' || userRole === 'admin' ? (
            <ActiveNetworksView
              networks={networks}
              loading={loading}
              error={error}
              onRefresh={loadNetworks}
              onDeployClick={() => handleDashboardNavigation('deploy')}
              userRole={userRole}
              userTier={userTier}
              userPermissions={userPermissions}
            />
          ) : (
            <NetworkConfigView
              onDeployStart={() => setDeploymentInProgress(true)}
              onDeployEnd={() => setDeploymentInProgress(false)}
              onDeploySuccess={(network) => {
                setNetworks((current) => [
                  ...current.filter((item) => item.networkId !== network.networkId),
                  network
                ]);
                handleDashboardNavigation('active');
                loadNetworks();
              }}
              userPermissions={userPermissions}
              userTier={userTier}
            />
          )}
        </main>
        {isTeamModalOpen && userRole !== 'admin' && userTier !== 'tier1_admin' && (
          <TeamModal
            onClose={() => setIsTeamModalOpen(false)}
            userTier={userTier}
          />
        )}
        {isAdminDirectoryOpen && (userRole === 'admin' || userTier === 'tier1_admin') && (
          <AdminDirectory onClose={() => setIsAdminDirectoryOpen(false)} />
        )}
        <footer className="app-footer">
          ChainForger &copy; {new Date().getFullYear()} &mdash; Phosphor CRT Local-First BaaS Sandbox
        </footer>
      </div>
    );
  }

  /* ── Default: Landing home page ── */
  return (
    <LandingPage
      isLoggedIn={isLoggedIn}
      userRole={userRole}
      activeCount={networks.length}
      onGoToApp={() => handleDashboardNavigation('active')}
      onSelectTab={handleDashboardNavigation}
      onGoToLogin={() => navigatePage('auth')}
      onLogout={handleLogout}
    />
  );
}
