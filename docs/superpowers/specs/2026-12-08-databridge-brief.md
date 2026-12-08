# DataBridge: Original Brief and MVP Scope

Source: the project owner's brief, recorded verbatim on 2026-12-08 (dashes in headings and list items were turned into colons; the wording is otherwise unchanged). The design lives in `2026-12-08-databridge-mvp-design.md`. Where the two differ, the MVP scope here and the design decisions there take precedence over the full product vision.

---

## Part 1: Full product vision

### Project: DataBridge
#### Multi-Tenant Data Import and Validation Platform

Build **DataBridge**, a SaaS platform that helps businesses import, transform, validate, and manage structured data from CSV files.

The platform addresses a common problem in businesses: data comes from different external systems with inconsistent column names, formats, and structures. DataBridge provides a centralized way to standardize this information and import it into a consistent database schema.

#### Core Concept

Users create destination datasets with predefined schemas, upload CSV files from external sources, map incoming columns to destination fields, configure data transformations, and validate records before importing them.

Data imports should be processed asynchronously, allowing users to monitor progress and review successful and failed records without waiting for the entire operation to finish.

#### Core Features

**1. User Authentication and Organizations**
- User registration, login, and logout.
- Organization creation and management.
- Multi-tenant workspaces.
- Organization member invitations.
- Role-based access control with OWNER, ADMIN, and MEMBER roles.
- Strict data isolation between organizations.

**2. Dataset Management**
- Create, view, edit, and delete datasets.
- Define custom dataset schemas.
- Configure individual fields with names, labels, and data types.
- Support STRING, NUMBER, EMAIL, DATE, and BOOLEAN field types.
- Configure required fields and unique constraints.
- View and manage previously imported records.

**3. CSV File Upload and Preview**
- Upload CSV files through a drag-and-drop interface.
- Parse CSV headers and detect available columns.
- Preview uploaded data before importing.
- Display file information and record counts.
- Validate file format and size.
- Support large CSV files without loading the entire file into memory.

**4. Column Mapping**
- Map incoming CSV columns to destination dataset fields.
- Support different naming conventions between source files and destination schemas.
- Identify missing mappings and unmapped required fields.
- Preview mapped records before processing.
- Save reusable mapping configurations as templates.

**5. Data Transformation**
Allow users to configure transformations for incoming fields before validation and import.

Supported transformations:
- TRIM: Remove leading and trailing whitespace.
- LOWERCASE: Convert text to lowercase.
- UPPERCASE: Convert text to uppercase.
- PARSE_DATE: Convert supported date formats.
- STRING_TO_NUMBER: Convert numeric strings into numbers.
- STRING_TO_BOOLEAN: Convert supported string values into booleans.

Support sequential transformations on individual fields.

**6. Data Validation**
Validate incoming records against the destination dataset schema.

Detect:
- Missing required values.
- Invalid email addresses.
- Invalid numeric values.
- Invalid dates.
- Invalid boolean values.
- Data type mismatches.
- Duplicate records.
- Unique constraint violations.

Each validation error should identify the affected row, column, error type, and a human-readable explanation.

**7. Asynchronous Import Processing**
- Process CSV imports using background jobs.
- Display import processing progress.
- Process records in configurable batches.
- Track total, successful, and failed records.
- Support job retries and exponential backoff.
- Support safe cancellation of eligible jobs.
- Ensure idempotent processing to prevent duplicate records when jobs are retried.
- Handle processing failures without losing previously committed records.

Import statuses: PENDING, PROCESSING, COMPLETED, COMPLETED_WITH_ERRORS, FAILED, CANCELLED.

**8. Import History and Reporting**
- View previous imports.
- Filter imports by status, dataset, and date.
- Display import summaries and processing statistics.
- Inspect individual import details.
- View successful and failed record counts.
- Examine validation errors at the row level.
- Download failed records as CSV files, including their corresponding validation errors.

**9. Dashboard and Analytics**
Provide an organization dashboard containing:
- Total imports.
- Successful imports.
- Failed imports.
- Currently processing imports.
- Total records processed.
- Recent import activity.
- Import success and failure trends.

All dashboard metrics should reflect actual application data.

#### Main Application Pages

Dashboard, Datasets, Dataset Details, Create Dataset, Import History, New Import, Import Details, Organization Settings, Organization Members, User Profile.

#### Import Workflow

1. Select an existing destination dataset.
2. Upload a CSV file.
3. Preview the uploaded records.
4. Map source columns to destination fields.
5. Configure field transformations.
6. Preview transformed records and run validation.
7. Review validation errors and import summary.
8. Confirm and execute the import.
9. Monitor asynchronous processing progress.
10. Review import results and download failed records when necessary.

#### Technology Preferences

- Frontend: Next.js, React, TypeScript, Tailwind CSS, shadcn/ui.
- Backend: Node.js, NestJS, TypeScript.
- Database: PostgreSQL.
- ORM: Prisma.
- Background Processing: BullMQ and Redis.
- File Storage: AWS S3.
- Local Development Storage: MinIO.
- Testing: Vitest or Jest, Supertest, and Playwright.
- Infrastructure: Docker and Docker Compose.

#### Design Direction

The application should resemble a modern B2B SaaS product. Use a clean, professional dashboard interface with:
- A persistent sidebar.
- A top navigation bar.
- Organization switching.
- Data tables with filtering and pagination.
- Clear status indicators.
- Interactive import progress displays.
- Consistent forms and dialogs.
- Responsive layouts.

Favor neutral colors, subtle borders, clean typography, and functional visualizations over excessive gradients or decorative animations.

#### Overall Goal

DataBridge should provide a reliable and intuitive way for organizations to standardize data coming from multiple external sources. The primary emphasis is on CSV ingestion, configurable column mapping, data transformations, validation, asynchronous processing, error reporting, and multi-tenant data management.

---

## Part 2: MVP scope and boundaries

The initial release of DataBridge must prioritize a complete, functional CSV import workflow rather than attempting to implement every possible data integration feature. The MVP should be usable from user registration through successful data import and error reporting.

### 1. In Scope: MVP

**Authentication and Organizations**
- User registration, login, and logout.
- Automatic organization creation during registration.
- Basic organization membership management.
- Three roles: OWNER, ADMIN, and MEMBER.
- Organization-level data isolation.

**Dataset Management**
- Create, edit, view, and delete datasets.
- Define dataset fields and their data types.
- Configure required fields and unique constraints.
- View records imported into a dataset.

**CSV Import**
- Support CSV files only.
- Upload one CSV file per import job.
- Display CSV headers and a sample of uploaded records.
- Support configurable file size and row limits.
- Provide column mapping between source CSV headers and destination dataset fields.
- Support saving and reusing mapping templates.

**Data Transformation**
Implement only these predefined transformations: TRIM, LOWERCASE, UPPERCASE, PARSE_DATE, STRING_TO_NUMBER, STRING_TO_BOOLEAN. Users must be able to configure transformations for individual mapped fields.

**Data Validation**
- Required field validation.
- Data type validation.
- Email format validation.
- Date format validation.
- Numeric and boolean validation.
- Unique constraint and duplicate detection.

Display validation errors with row numbers, affected columns, and descriptive messages.

**Background Processing**
- Process imports asynchronously using BullMQ and Redis.
- Process records in batches.
- Display import progress through periodic polling.
- Track successful and failed records.
- Implement configurable retry attempts and exponential backoff.
- Ensure retry-safe and idempotent processing.
- Support cancellation where safe.

**Import Results**
- Import history with pagination and status filtering.
- Individual import details and processing statistics.
- Row-level validation error reporting.
- CSV export of failed records with associated error messages.

**Dashboard**
- Total imports.
- Successful imports.
- Failed imports.
- Currently processing imports.
- Total records processed.
- Basic import activity chart.

**Infrastructure**
- Docker-based local development environment.
- PostgreSQL, Redis, and MinIO integration.
- Environment-based configuration.
- Database migrations and development seed data.
- Basic automated unit and integration tests.

### 2. Out of Scope: Future Releases

**External Integrations**
- Direct integrations with third-party platforms such as Salesforce, HubSpot, or Google Sheets.
- Automated synchronization with external databases.
- Third-party API ingestion.
- Scheduled or recurring imports.
- Webhook-triggered imports.

**Advanced Data Processing**
- Excel, JSON, XML, and other file formats.
- Multiple file uploads within one import job.
- Complex conditional transformation pipelines.
- User-defined JavaScript, Python, or SQL transformations.
- Visual ETL workflow builders.
- Cross-dataset joins and data enrichment.
- Automated duplicate merging and record reconciliation.
- Advanced data profiling.

**Advanced Platform Features**
- Subscription management and billing.
- SSO and enterprise authentication.
- Granular permission configuration.
- Public API keys for external integrations.
- Advanced audit logging.
- Custom report builders.
- Machine learning-based data cleaning.
- Distributed processing across multiple organizations or regions.

### 3. MVP Acceptance Criteria

1. A user registers and receives a new organization workspace.
2. The user creates a dataset and defines its schema.
3. The user uploads a CSV file.
4. The application parses the file and displays a preview.
5. The user maps CSV columns to dataset fields.
6. The user configures supported transformations.
7. The application validates records and identifies invalid rows.
8. The user reviews the validation summary and confirms the import.
9. The backend queues the import for asynchronous processing.
10. The user can monitor processing progress.
11. Valid records are persisted in the destination dataset.
12. Invalid records and their associated errors are recorded.
13. The user can inspect the completed import and download failed records.
14. Retrying eligible failed jobs does not unintentionally duplicate previously imported records.
15. Users cannot access datasets, imports, or records belonging to other organizations.

### 4. Scope Management Rules

- Build the MVP before implementing features listed under future releases.
- Do not introduce unnecessary abstractions or infrastructure for hypothetical future requirements.
- Prefer straightforward, maintainable implementations over premature optimization.
- Do not substitute mock functionality for required MVP features.
- Keep the application modular enough to support future expansion without overengineering the initial release.
- Any additional feature that is not explicitly required by the MVP should be treated as a future enhancement.

**Definition of Done:** The MVP must run locally, support the complete CSV import workflow, persist actual data, process imports asynchronously, enforce tenant isolation, and pass its essential automated tests.

### 5. Organization Membership and Invitations (owner's addendum)

- Users can belong to multiple organizations.
- Users can switch between organizations using an organization selector.
- OWNER and ADMIN users can create invitations.
- An invitation contains the recipient's email address, assigned role, creation date, expiration date, and status.
- Support OWNER, ADMIN, and MEMBER roles, but only allow OWNER and ADMIN invitations according to the inviter's permissions. An ADMIN must not be able to invite another OWNER.
- Generate a unique, secure invitation link that administrators can copy and share manually.
- The recipient can accept an invitation whether they already have an account or need to register.
- The authenticated user's email must match the invitation's intended email address.
- Invitations must be single-use and expire after a configurable period, defaulting to 7 days.
- Administrators can view pending invitations and revoke them.
- Prevent duplicate invitations and invitations to existing organization members.

No email delivery service is required for the MVP. The invitation link is distributed manually.
