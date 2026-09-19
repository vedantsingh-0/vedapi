function HeroSection() {
  return (
    <section className="relative bg-white overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-32">
        <div className="text-center">
          <h2 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-gray-900 tracking-tight">
            Physiotherapy at your doorstep
          </h2>
          <p className="mt-6 text-lg sm:text-xl text-gray-600 max-w-3xl mx-auto">
            Book verified physiotherapists for home visits or clinic
            appointments in Varanasi. Professional care, convenient scheduling,
            transparent pricing.
          </p>
          <div className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-4">
            <a
              href="#"
              className="w-full sm:w-auto bg-blue-600 text-white px-8 py-3 rounded-lg text-base font-medium hover:bg-blue-700 transition-colors"
            >
              Book a Session
            </a>
            <a
              href="#"
              className="w-full sm:w-auto bg-white text-blue-600 border-2 border-blue-600 px-8 py-3 rounded-lg text-base font-medium hover:bg-blue-50 transition-colors"
            >
              How It Works
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

export default HeroSection;
