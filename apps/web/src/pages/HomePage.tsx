import HeroSection from "../components/HeroSection";
import FeaturesSection from "../components/FeaturesSection";
import ServiceAreaSection from "../components/ServiceAreaSection";
import Footer from "../components/Footer";

function HomePage() {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <header className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center">
              <h1 className="text-xl font-bold text-gray-900">PhysioFlow</h1>
            </div>
            <nav className="flex items-center space-x-4">
              <a
                href="#"
                className="text-gray-600 hover:text-gray-900 px-3 py-2 rounded-md text-sm font-medium"
              >
                Sign In
              </a>
              <a
                href="#"
                className="bg-blue-600 text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-blue-700"
              >
                Get Started
              </a>
            </nav>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <HeroSection />
        <FeaturesSection />
        <ServiceAreaSection />
      </main>

      <Footer />
    </div>
  );
}

export default HomePage;
