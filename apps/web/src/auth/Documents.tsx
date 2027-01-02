import { accept } from "./documentFiles";

export function DocumentFields({
  academic,
  uploading,
  change,
}: {
  academic: boolean;
  uploading: boolean;
  change: (academic: boolean) => void;
}) {
  return (
    <>
      {!uploading && (
        <div className="vd-proof">
          <label>
            <input
              type="checkbox"
              checked={academic}
              onChange={(e) => change(e.target.checked)}
            />
            I don’t have a professional registration number yet
          </label>
        </div>
      )}
      {academic ? (
        <>
          <label>
            University roll number
            <span className="vd-input">
              <input
                name="rollNumber"
                required
                minLength={2}
                maxLength={80}
                autoComplete="off"
                placeholder="As shown on your result"
              />
            </span>
          </label>
          <label>
            Passing year
            <span className="vd-input">
              <input
                name="graduationYear"
                type="number"
                min={1950}
                max={new Date().getFullYear()}
                required
                placeholder="Year you passed"
              />
            </span>
          </label>
          <label>
            Final BPT result or degree certificate (optional)
            <input
              className="vd-file"
              type="file"
              name="degree"
              accept={accept}
            />
          </label>
          <small className="vd-field-help">
            Vedapi can review your academic record using the university roll
            number and passing year. You still need professional registration
            for sign-in and bookings.
          </small>
        </>
      ) : (
        <>
          <label>
            Professional registration number
            {!uploading && " (optional to apply)"}
            <span className="vd-input">
              <input
                name="licenseNumber"
                aria-describedby="registration-help"
                placeholder="As shown on your certificate"
                required
                minLength={3}
                maxLength={100}
                autoComplete="off"
              />
            </span>
            <small id="registration-help" className="vd-field-help">
              Enter the number issued to you as a professional, not a clinic ID,
              college roll number or Vedapi ID.
            </small>
          </label>
          <label>
            Registration certificate
            <input
              className="vd-file"
              type="file"
              name="registration"
              accept={accept}
              required
            />
          </label>
          {!uploading && (
            <label>
              Qualification certificate (optional)
              <input
                className="vd-file"
                type="file"
                name="degree"
                accept={accept}
              />
            </label>
          )}
        </>
      )}
      <small className="vd-field-help">
        PDF, JPG or PNG, up to 2 MB each. Only Vedapi’s platform admin can
        review these files. Use test documents only on staging.
      </small>
    </>
  );
}
