function Footer() {
  return (
    <footer className="bg-gray-900 text-gray-400 py-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          <div>
            <h5 className="text-white font-semibold mb-4">PhysioFlow</h5>
            <p className="text-sm">Quality physiotherapy at your doorstep.</p>
          </div>
          <div>
            <h5 className="text-white font-semibold mb-4">For Patients</h5>
            <ul className="space-y-2 text-sm">
              <li>
                <a href="#" className="hover:text-white">
                  Book a Session
                </a>
              </li>
              <li>
                <a href="#" className="hover:text-white">
                  Find a Physiotherapist
                </a>
              </li>
              <li>
                <a href="#" className="hover:text-white">
                  Pricing
                </a>
              </li>
            </ul>
          </div>
          <div>
            <h5 className="text-white font-semibold mb-4">For Professionals</h5>
            <ul className="space-y-2 text-sm">
              <li>
                <a href="#" className="hover:text-white">
                  Join Our Network
                </a>
              </li>
              <li>
                <a href="#" className="hover:text-white">
                  Partner Clinics
                </a>
              </li>
            </ul>
          </div>
          <div>
            <h5 className="text-white font-semibold mb-4">Company</h5>
            <ul className="space-y-2 text-sm">
              <li>
                <a href="#" className="hover:text-white">
                  About Us
                </a>
              </li>
              <li>
                <a href="#" className="hover:text-white">
                  Contact
                </a>
              </li>
              <li>
                <a href="#" className="hover:text-white">
                  Privacy Policy
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="mt-12 pt-8 border-t border-gray-800 text-center text-sm">
          <p>&copy; 2024 PhysioFlow. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
