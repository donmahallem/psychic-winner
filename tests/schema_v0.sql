-- The schema before versioned migrations (2026-12-28), as SQLite. Do not change it.
CREATE TABLE findings (
	id INTEGER NOT NULL,
	legacy_id VARCHAR(32),
	title VARCHAR(255) NOT NULL,
	status VARCHAR(24) NOT NULL,
	severity VARCHAR(24) NOT NULL,
	advice VARCHAR(255) NOT NULL,
	baseline_commit VARCHAR(64) NOT NULL,
	last_verified_commit VARCHAR(64) NOT NULL,
	source VARCHAR(128) NOT NULL,
	upstream_crate VARCHAR(64) NOT NULL,
	pr_number INTEGER,
	pr_url VARCHAR(255) NOT NULL,
	pr_state VARCHAR(24) NOT NULL,
	pr_ci VARCHAR(24) NOT NULL,
	pr_note VARCHAR(255) NOT NULL,
	issue_number INTEGER,
	problem TEXT NOT NULL,
	cause TEXT NOT NULL,
	"plan" TEXT NOT NULL,
	verification TEXT NOT NULL,
	scope_notes TEXT NOT NULL,
	notes_md TEXT NOT NULL,
	impact INTEGER,
	confidence INTEGER,
	effort INTEGER,
	conflict_risk INTEGER,
	maintainer_signal INTEGER,
	parent_id INTEGER,
	source_md_file VARCHAR(255) NOT NULL,
	created_at DATETIME NOT NULL,
	updated_at DATETIME NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(parent_id) REFERENCES findings (id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX ix_findings_legacy_id ON findings (legacy_id);
CREATE INDEX ix_findings_parent_id ON findings (parent_id);
CREATE INDEX ix_findings_pr_number ON findings (pr_number);
CREATE INDEX ix_findings_severity ON findings (severity);
CREATE INDEX ix_findings_source ON findings (source);
CREATE INDEX ix_findings_status ON findings (status);
CREATE TABLE test_baselines (
	id INTEGER NOT NULL,
	crate_name VARCHAR(64) NOT NULL,
	test_name VARCHAR(191) NOT NULL,
	profile VARCHAR(32) NOT NULL,
	verdict VARCHAR(24) NOT NULL,
	expected_max_seconds FLOAT NOT NULL,
	last_observed_seconds FLOAT,
	last_seen_commit VARCHAR(64) NOT NULL,
	reason VARCHAR(255) NOT NULL,
	updated_at DATETIME NOT NULL,
	PRIMARY KEY (id),
	CONSTRAINT uq_test_baseline UNIQUE (crate_name, test_name, profile)
);
CREATE INDEX ix_test_baselines_crate_name ON test_baselines (crate_name);
CREATE INDEX ix_test_baselines_test_name ON test_baselines (test_name);
CREATE INDEX ix_test_baselines_verdict ON test_baselines (verdict);
CREATE TABLE finding_crates (
	id INTEGER NOT NULL,
	finding_id INTEGER NOT NULL,
	crate_name VARCHAR(64) NOT NULL,
	PRIMARY KEY (id),
	CONSTRAINT uq_finding_crate UNIQUE (finding_id, crate_name),
	FOREIGN KEY(finding_id) REFERENCES findings (id) ON DELETE CASCADE
);
CREATE INDEX ix_finding_crates_crate_name ON finding_crates (crate_name);
CREATE INDEX ix_finding_crates_finding_id ON finding_crates (finding_id);
CREATE TABLE finding_events (
	id INTEGER NOT NULL,
	finding_id INTEGER NOT NULL,
	event_type VARCHAR(32) NOT NULL,
	summary VARCHAR(255) NOT NULL,
	created_at DATETIME NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(finding_id) REFERENCES findings (id) ON DELETE CASCADE
);
CREATE INDEX ix_finding_events_finding_id ON finding_events (finding_id);
CREATE TABLE finding_files (
	id INTEGER NOT NULL,
	finding_id INTEGER NOT NULL,
	crate_name VARCHAR(64) NOT NULL,
	file_path VARCHAR(255) NOT NULL,
	start_line INTEGER,
	end_line INTEGER,
	symbol VARCHAR(128) NOT NULL,
	note VARCHAR(255) NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(finding_id) REFERENCES findings (id) ON DELETE CASCADE
);
CREATE INDEX ix_finding_files_crate_name ON finding_files (crate_name);
CREATE INDEX ix_finding_files_file_path ON finding_files (file_path);
CREATE INDEX ix_finding_files_finding_id ON finding_files (finding_id);
CREATE INDEX ix_finding_files_path_lines ON finding_files (file_path, start_line, end_line);
CREATE TABLE finding_relations (
	id INTEGER NOT NULL,
	from_id INTEGER NOT NULL,
	to_id INTEGER NOT NULL,
	kind VARCHAR(32) NOT NULL,
	reason VARCHAR(255) NOT NULL,
	created_at DATETIME NOT NULL,
	PRIMARY KEY (id),
	CONSTRAINT uq_finding_relation UNIQUE (from_id, to_id, kind),
	FOREIGN KEY(from_id) REFERENCES findings (id) ON DELETE CASCADE,
	FOREIGN KEY(to_id) REFERENCES findings (id) ON DELETE CASCADE
);
CREATE INDEX ix_finding_relations_from_id ON finding_relations (from_id);
CREATE INDEX ix_finding_relations_kind ON finding_relations (kind);
CREATE INDEX ix_finding_relations_to_id ON finding_relations (to_id);
CREATE TABLE finding_tags (
	id INTEGER NOT NULL,
	finding_id INTEGER NOT NULL,
	tag VARCHAR(48) NOT NULL,
	PRIMARY KEY (id),
	CONSTRAINT uq_finding_tag UNIQUE (finding_id, tag),
	FOREIGN KEY(finding_id) REFERENCES findings (id) ON DELETE CASCADE
);
CREATE INDEX ix_finding_tags_finding_id ON finding_tags (finding_id);
CREATE INDEX ix_finding_tags_tag ON finding_tags (tag);
CREATE TABLE leads (
	id INTEGER NOT NULL,
	fingerprint VARCHAR(191),
	source VARCHAR(128) NOT NULL,
	status VARCHAR(24) NOT NULL,
	title VARCHAR(255) NOT NULL,
	summary TEXT NOT NULL,
	suggested_tags VARCHAR(255) NOT NULL,
	severity VARCHAR(24) NOT NULL,
	baseline_commit VARCHAR(64) NOT NULL,
	metrics_json TEXT NOT NULL,
	promoted_finding_id INTEGER,
	created_at DATETIME NOT NULL,
	updated_at DATETIME NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(promoted_finding_id) REFERENCES findings (id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX ix_leads_fingerprint ON leads (fingerprint);
CREATE INDEX ix_leads_promoted_finding_id ON leads (promoted_finding_id);
CREATE INDEX ix_leads_source ON leads (source);
CREATE INDEX ix_leads_status ON leads (status);
CREATE TABLE lead_files (
	id INTEGER NOT NULL,
	lead_id INTEGER NOT NULL,
	crate_name VARCHAR(64) NOT NULL,
	file_path VARCHAR(255) NOT NULL,
	start_line INTEGER,
	end_line INTEGER,
	symbol VARCHAR(128) NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(lead_id) REFERENCES leads (id) ON DELETE CASCADE
);
CREATE INDEX ix_lead_files_crate_name ON lead_files (crate_name);
CREATE INDEX ix_lead_files_file_path ON lead_files (file_path);
CREATE INDEX ix_lead_files_lead_id ON lead_files (lead_id);
CREATE INDEX ix_lead_files_path_lines ON lead_files (file_path, start_line, end_line);
