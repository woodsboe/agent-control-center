'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Select } from '@/components/ui';
import type {
  AzureReleaseConfig,
  AzureReleaseEvidence,
  AzureReleaseOptions,
  AzureReleaseQuery,
  RemoteClient,
} from '@/domain/remote';
import s from './remote.module.css';

export type ReleaseSelection = Pick<
  AzureReleaseConfig,
  'definitionId' | 'artifactAlias' | 'productionEnvironmentId'
>;

const choices = (items: { id: number; name: string }[]) =>
  items.map(({ id, name }) => ({ id: String(id), label: name }));

// The parent keys this picker by account, organization and project. Loading
// choices never writes the project preference or starts a deployment check.
export function AzureReleaseFields({
  client,
  query,
  value,
  onChange,
  evidence,
  disabled,
}: {
  client: RemoteClient;
  query: AzureReleaseQuery;
  value?: ReleaseSelection;
  onChange: (selection?: ReleaseSelection) => void;
  evidence?: AzureReleaseEvidence;
  disabled: boolean;
}) {
  const [options, setOptions] = useState<AzureReleaseOptions>(() => {
    if (!value) return {};
    return {
      pipelines: [
        { id: value.definitionId, name: evidence?.pipeline || 'Pipeline #' + value.definitionId },
      ],
      artifacts: [value.artifactAlias],
      environments: evidence?.environments.map(({ id, name }) => ({ id, name })) ?? [
        {
          id: value.productionEnvironmentId,
          name: 'Environment #' + value.productionEnvironmentId,
        },
      ],
    };
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load(definitionId?: number) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setLoading(true);
    onChange();
    setOptions(definitionId ? { pipelines: options.pipelines } : {});
    try {
      const result = await client.azureReleaseOptions(
        { ...query, definitionId },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!definitionId) {
        if (!result.pipelines?.length)
          setError('No classic release pipelines found in this project.');
        setOptions(result);
        return;
      }
      const { artifacts, environments } = result;
      if (!artifacts?.length || !environments?.length) {
        setError('Choose a pipeline with a Build artifact and at least one environment.');
        return;
      }
      setOptions({ pipelines: options.pipelines, artifacts, environments });
      onChange({
        definitionId,
        artifactAlias: artifacts.length === 1 ? artifacts[0] : '',
        productionEnvironmentId: 0,
      });
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(
          reason instanceof Error ? reason.message : 'Unable to load Azure DevOps Releases.',
        );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  const ready = !!query.organization && !!query.project;
  const props = { hideLabel: false, isDisabled: disabled || loading };
  return (
    <>
      <div className={s.inline}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          isDisabled={!ready || disabled || loading}
          onPress={() => void load()}
        >
          Load pipelines
        </Button>
        {loading && (
          <span className={s.small} role="status">
            Loading…
          </span>
        )}
      </div>
      {error && <span role="alert">{error}</span>}
      {!!options.pipelines?.length && (
        <Select
          {...props}
          label="Release pipeline"
          options={choices(options.pipelines)}
          value={value ? String(value.definitionId) : ''}
          placeholder="Choose a pipeline"
          onChange={(id) => void load(Number(id))}
        />
      )}
      {value && options.artifacts && options.environments && (
        <>
          <Select
            {...props}
            label="Build artifact"
            options={options.artifacts.map((id) => ({ id, label: id }))}
            value={value.artifactAlias}
            placeholder="Choose the build for this repository"
            onChange={(artifactAlias) => onChange({ ...value, artifactAlias })}
          />
          <Select
            {...props}
            label="Production environment"
            options={choices(options.environments)}
            value={value.productionEnvironmentId ? String(value.productionEnvironmentId) : ''}
            placeholder="Choose production"
            onChange={(id) => onChange({ ...value, productionEnvironmentId: Number(id) })}
          />
        </>
      )}
    </>
  );
}
