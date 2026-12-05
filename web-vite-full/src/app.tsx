import { LocationProvider, ErrorBoundary, Router, Route, useLocation } from 'preact-iso';
import Navbar from './layout/Navbar';
import About from './page/about';
import WifiManager from './page/wifiManager';
import ClockSettings from './page/clock';
import { FunctionalComponent } from 'preact';
import { useEffect } from 'preact/hooks';
import Timer from './page/timer';
import ThmDashboard from './page/thm';
import TempDashboard from './page/temp';
import LinkCode from './page/linkCode';
import Home from './page/home';

/** fall-back route (handles unroutable URLs) */
interface ErrorProps {
  type: number;
  url: string;
}

const Error: FunctionalComponent<ErrorProps> = ({ type, url }) => {
  //force redirect to home page
  const { route } = useLocation();

  useEffect(() => {
    console.log("Redirecting to /");
    route("/", true); //redirect to home page
  }, []);
  return (
    <div>
      <h1>Error {type}</h1>
      <p>Page not found: {url}</p>
    </div>
  );
};

export function App() {

  return (
    <LocationProvider>
      <ErrorBoundary>
        <div className="flex flex-col h-screen">
          <Navbar />
          <main class="w-full flex flex-grow overflow-auto">
            <div className="mx-auto w-full max-w-screen-xl px-4 py-6" id="main">
              <Router>
                <Route path="/" component={Home} />
                <Route path="/wifi" component={WifiManager} />
                <Route path="/clock" component={ClockSettings} />
                <Route path="/link" component={LinkCode} />
                <Route path="/about" component={About} />
                <Route path="/timer" component={Timer} />
                <Route path="/thm" component={ThmDashboard} />
                <Route path="/temp" component={TempDashboard} />
                <Route default component={() => <Error type={404} url={window.location.href} />} />
              </Router>
            </div>
          </main>
        </div>
      </ErrorBoundary>
    </LocationProvider>
  )
}
