import { groupTools } from '@/lib/mcp-choices.mjs';
import { RESUME_MCP_TOOLS } from '@/lib/resume-mcp';

// Keep the signed-in resume list and both credit-bearing generators separate.
// Sensitive answers and extra grants are still checked against the chosen input.
export const resumeCatalog = groupTools(RESUME_MCP_TOOLS, {
  rolepatch_resume_utilities: {
    description: 'Resolve a job, compare keywords or export a PDF without generation credits.',
    options: {
      job: 'rolepatch_resolve_job',
      keywords: 'rolepatch_check_keywords',
      pdf: 'rolepatch_render_resume_pdf',
    },
  },
  rolepatch_read_career: {
    description: 'Read career profiles, records and Interview Q&A.',
    options: {
      profiles: 'rolepatch_profiles_list',
      profile: 'rolepatch_profiles_get',
      records: 'rolepatch_career_records_list',
      record: 'rolepatch_career_records_get',
    },
  },
  rolepatch_edit_career: {
    description: 'Manage career profiles and records, including Interview Q&A.',
    options: {
      create_profile: 'rolepatch_profiles_create',
      update_profile: 'rolepatch_profiles_update',
      archive_profile: 'rolepatch_profiles_archive',
      save_record: 'rolepatch_career_records_upsert',
      import_records: 'rolepatch_career_records_bulk_upsert',
      delete_record: 'rolepatch_career_records_delete',
    },
  },
  rolepatch_read_applications: {
    description: 'Find tracked applications and their event history.',
    options: {
      applications: 'rolepatch_applications_list',
      application: 'rolepatch_applications_get',
      events: 'rolepatch_application_events_list',
    },
  },
  rolepatch_edit_applications: {
    description: 'Manage application tracking and record events. Never submits an application.',
    options: {
      create: 'rolepatch_applications_create',
      update: 'rolepatch_applications_update',
      delete: 'rolepatch_applications_delete',
      import: 'rolepatch_applications_bulk_upsert',
      add_event: 'rolepatch_application_events_add',
    },
  },
  rolepatch_read_materials: {
    description: 'Read application materials and saved resume revisions.',
    options: {
      materials: 'rolepatch_materials_list',
      material: 'rolepatch_materials_get',
      versions: 'rolepatch_resume_versions_list',
      version: 'rolepatch_resume_versions_get',
    },
  },
  rolepatch_edit_materials: {
    description: 'Manage application materials and saved resume versions.',
    options: {
      save_material: 'rolepatch_materials_upsert',
      delete_material: 'rolepatch_materials_delete',
      save_version: 'rolepatch_resume_versions_save',
      update_version: 'rolepatch_resume_versions_update',
      archive_version: 'rolepatch_resume_versions_archive',
    },
  },
});
