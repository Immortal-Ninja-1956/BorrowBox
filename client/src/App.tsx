import { SessionNotifications } from "@/components/Notifications";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import Navbar from "./components/Navbar";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import { lazy, Suspense, useEffect, useRef } from "react";

const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const loadMarketplace = () => import("./pages/Marketplace");
const Marketplace = lazy(loadMarketplace);
// Overlap route code with session verification, without initiating any data requests.
if (window.location.pathname === "/marketplace") void loadMarketplace().catch(() => {});
const ItemDetail = lazy(() => import("./pages/ItemDetail"));
const CreatePost = lazy(() => import("./pages/CreatePost"));
const EditPost = lazy(() => import("./pages/EditPost"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Profile = lazy(() => import("./pages/Profile"));
const PublicProfile = lazy(() => import("./pages/PublicProfile"));
const BuyerConfirmation = lazy(() => import("./pages/BuyerConfirmation"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));

const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));

function Router() {
  const [location] = useLocation();
  const main = useRef<HTMLElement>(null);
  const previous = useRef(location);
  useEffect(() => {
    if (window.location.hash === "#how-it-works") {
      document.getElementById("how-it-works")?.scrollIntoView();
    } else if (previous.current !== location) {
      window.scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
    }
    previous.current = location;
  }, [location]);

  return (
    <main id="main" ref={main} tabIndex={-1}>
      <Suspense
        fallback={
          <p className="container py-12 text-muted-foreground" role="status">
            Loading…
          </p>
        }
      >
        <Switch location={location}>
          <Route path="/" component={Home} />

          <Route path="/login" component={Login} />
          <Route path="/register" component={Register} />
          <Route path="/verify-email" component={VerifyEmail} />
          <Route path="/forgot-password" component={ForgotPassword} />
          <Route path="/reset-password" component={ResetPassword} />
          <Route path="/marketplace" component={Marketplace} />
          <Route path="/item/:id" component={ItemDetail} />
          <Route path="/create-post" component={CreatePost} />
          <Route path="/edit-post/:id" component={EditPost} />
          <Route path="/dashboard" component={Dashboard} />
          <Route path="/profile" component={Profile} />
          <Route path="/user/:id" component={PublicProfile} />
          <Route path="/admin" component={AdminDashboard} />
          <Route path="/confirm/:dealId" component={BuyerConfirmation} />
          <Route path="/404" component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </main>
  );
}

import OfflineBanner from "./components/OfflineBanner";

function App() {
  return (
    <ErrorBoundary>
        <ThemeProvider defaultTheme="light" switchable>
            <a
              href="#main"
              className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-card focus:p-3"
            >
              Skip to content
            </a>
            <OfflineBanner />
            <SessionNotifications>
              <Navbar />
              <Router />
            </SessionNotifications>
        </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
