import { useRef } from 'react';
import {
  CommitIcon,
  CommitAndPushIcon,
  PushIcon,
  PullRequestIcon,
  GitHubIcon,
  GitLabIcon,
  BitbucketIcon,
} from './GitIcons';
import { useMenuKeyboard } from '../hooks/useMenuKeyboard';

export default function GitActionPicker({
  id,
  triggerRef,
  remoteUrl,
  onAction,
  onClose,
  committed,
}) {
  const ref = useRef(null);
  const { onKeyDown, close } = useMenuKeyboard({
    menuRef: ref,
    triggerRef,
    onClose,
  });

  const titleId = `${id}-title`;

  const isGitLab = remoteUrl && remoteUrl.toLowerCase().includes('gitlab');
  const isGitHub = remoteUrl && remoteUrl.toLowerCase().includes('github');
  const isBitbucket =
    remoteUrl && remoteUrl.toLowerCase().includes('bitbucket');
  const prLabel = isGitLab ? 'Create MR' : 'Create PR';

  let PrIcon = PullRequestIcon;
  if (isGitHub) PrIcon = GitHubIcon;
  else if (isGitLab) PrIcon = GitLabIcon;
  else if (isBitbucket) PrIcon = BitbucketIcon;

  // Back on the trigger first: the action may open a dialog that takes focus
  const handleAction = (action) => {
    close(true);
    onAction(action);
  };

  const actions = [
    { action: 'commit', label: 'Commit', Icon: CommitIcon, needsChanges: true },
    {
      action: 'commit-and-push',
      label: 'Commit & push',
      Icon: CommitAndPushIcon,
      needsChanges: true,
    },
    { action: 'push', label: 'Push', Icon: PushIcon },
    { action: 'pr', label: prLabel, Icon: PrIcon },
  ];

  return (
    <div
      className="send-medium-picker git-action-picker"
      ref={ref}
      onKeyDown={onKeyDown}
    >
      <div className="send-medium-title" id={titleId}>
        Git actions
      </div>
      <div
        id={id}
        className="send-medium-list"
        role="menu"
        aria-labelledby={titleId}
      >
        {actions.map(({ action, label, Icon, needsChanges }) => (
          <button
            key={action}
            type="button"
            className="git-action-option"
            role="menuitem"
            tabIndex={-1}
            disabled={needsChanges && committed}
            onClick={() => handleAction(action)}
          >
            <Icon className="git-action-icon" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
