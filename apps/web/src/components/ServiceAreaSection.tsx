function ServiceAreaSection() {
  return (
    <section className="py-20 bg-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <h3 className="text-3xl sm:text-4xl font-bold text-gray-900">
          Serving Varanasi
        </h3>
        <p className="mt-4 text-lg text-gray-600 max-w-2xl mx-auto">
          Currently serving Lanka and Durgakund areas with a growing network of
          physiotherapists.
        </p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-4 text-gray-600">
          <span className="bg-gray-100 px-4 py-2 rounded-full text-sm font-medium">
            Lanka
          </span>
          <span className="bg-gray-100 px-4 py-2 rounded-full text-sm font-medium">
            Durgakund
          </span>
          <span className="bg-gray-100 px-4 py-2 rounded-full text-sm font-medium">
            ~20 km radius
          </span>
        </div>
      </div>
    </section>
  );
}

export default ServiceAreaSection;
