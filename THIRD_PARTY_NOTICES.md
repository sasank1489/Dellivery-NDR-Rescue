# Third-Party Notices

This repository and deployed application include a transformed, sharded lookup index derived from public Indian postal directory data.

## All India Pincode Directory (India Post)

- **Originating Authority**: Department of Posts, Ministry of Communications, Government of India
- **Official Source URL**: https://data.gov.in/resource/all-india-pincode-directory-till-last-month
- **Official Catalog URL**: https://data.gov.in/catalog/all-india-pincode-directory-through-webservice
- **Upstream Licence**: Government Open Data License – India (GODL-India)
  - Licence URL: https://data.gov.in/government-open-data-license-india
- **Third-Party Mirror Used**: https://github.com/dropdevrahul/pincodes-india
  - Mirror Raw CSV URL: https://raw.githubusercontent.com/dropdevrahul/pincodes-india/main/pincode.csv
  - Mirror Licence: MIT License — https://github.com/dropdevrahul/pincodes-india/blob/main/LICENSE
  - Mirror Commit SHA (`pincode.csv`): `d26206918dd2fb9f155bfba18de0421bd5fa0ca8`
  - Mirror Commit Date: `2024-05-05T10:14:52Z`
  - Upstream Snapshot / Publication Date: **Unknown / Unverified** (not recorded in the mirror commit or CSV header)
- **Verified Source File**:
  - Size: `23,760,720` bytes
  - SHA-256: `84AF12FA29ADDDEDFA9ADDCF46546000D89D2E2899B2993DC88050FAFC8861E2`

### Important Disclosure

- This dataset is a **transformed historical snapshot** obtained through a third-party GitHub mirror (`dropdevrahul/pincodes-india`) and converted into compact sharded JSON assets (`postal/pin/*.json`, `postal/loc/*.json`, `postal/metadata.json`) for zero-cost static lookup.
- It is **not** guaranteed to be current, complete, or free of errors, and it is **not** endorsed by or affiliated with the Department of Posts or the Government of India.
- The `indexGeneratedAt` timestamp in `postal/metadata.json` reflects only when the sharded JSON assets were built locally — **not** when the underlying India Post directory was last updated.
- Postal directory presence does **not** guarantee courier/TMS delivery serviceability; real-time serviceability is checked separately against the Dellivery TMS API.
- The generated postal assets contain only public postal directory information (PIN codes, state/UT names, district names, post office names, delivery/office type flags) and **no** private customer data.

### Mirror Repository Licence Text (MIT)

The `dropdevrahul/pincodes-india` repository is distributed under the MIT License. See https://github.com/dropdevrahul/pincodes-india/blob/main/LICENSE for the full licence text. Underlying official postal records remain subject to the Government Open Data License – India (GODL-India): https://data.gov.in/government-open-data-license-india.
