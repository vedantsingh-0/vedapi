import { accept } from "./documentFiles";
export function DocumentFields() {
  return (
    <>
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
      <label>
        Qualification certificate (optional)
        <input className="vd-file" type="file" name="degree" accept={accept} />
      </label>
      <small className="vd-field-help">
        PDF, JPG or PNG, up to 2 MB each. Only Vedapi’s platform admin can
        review these files. Use test documents only on staging.
      </small>
    </>
  );
}
