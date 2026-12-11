/**
 * Poll widget. The server renders each `:::poll` block as plain markup:
 *   <div class="poll" data-poll-id="..."> question + <ol class="poll-options"><li>…</li></ol> </div>
 * This module turns that markup into voting buttons with live counts.
 *
 * Votes live in the shared Yjs document at  polls -> pollId -> userId -> option.
 * The browser only READS that map. To vote it sends a `vote` message and the
 * server writes the vote under the signed-in user's ID, so nobody can vote
 * as someone else.
 *
 * All text is added with textContent, never innerHTML, so poll text cannot
 * inject markup.
 */
export function setupPolls({ root, getReplica, getUserId, canVote, sendVote }) {
  const pollElements = () => root.querySelectorAll('.poll[data-poll-id]');

  // Count the votes for one poll and find which option the current user chose.
  function tally(pollId, size) {
    const counts = new Array(size).fill(0);
    let mine = null;
    const votes = getReplica()?.doc.getMap('polls').get(pollId);
    // A real vote entry is a Y.Map (it has forEach). Anything else is ignored.
    if (votes && typeof votes.forEach === 'function') {
      const me = String(getUserId());
      votes.forEach((option, user) => {
        if (!Number.isSafeInteger(option) || option < 0 || option >= size)
          return;
        counts[option] += 1;
        if (user === me) mine = option;
      });
    }
    return { counts, mine };
  }

  // Replace the plain list of one poll with buttons. Runs once per render.
  function build(poll) {
    const labels = [...poll.querySelectorAll('.poll-options > li')].map(
      (item) => item.textContent ?? '',
    );
    const list = document.createElement('ul');
    list.className = 'poll-options';
    labels.forEach((label, index) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'poll-option';
      const text = document.createElement('span');
      text.className = 'poll-label';
      text.textContent = label;
      const count = document.createElement('span');
      count.className = 'poll-count';
      button.append(text, count);
      button.addEventListener('click', () =>
        sendVote(poll.dataset.pollId, index),
      );
      item.append(button);
      list.append(item);
    });
    const total = document.createElement('p');
    total.className = 'poll-total';
    total.setAttribute('aria-live', 'polite');
    poll.querySelector('.poll-options')?.replaceWith(list);
    poll.append(total);
  }

  // Refresh counts, the highlighted choice and the disabled state of one poll.
  function update(poll) {
    const buttons = poll.querySelectorAll('.poll-option');
    const { counts, mine } = tally(poll.dataset.pollId, buttons.length);
    const sum = counts.reduce((a, b) => a + b, 0);
    const allowed = canVote();
    buttons.forEach((button, index) => {
      button.disabled = !allowed;
      button.setAttribute('aria-pressed', String(mine === index));
      button.querySelector('.poll-count').textContent = String(counts[index]);
      button.style.setProperty(
        '--share',
        sum ? `${Math.round((counts[index] / sum) * 100)}%` : '0%',
      );
    });
    const status = allowed
      ? ''
      : ' · reconnecting, voting is paused until the connection returns';
    poll.querySelector('.poll-total').textContent =
      `${sum} vote${sum === 1 ? '' : 's'}` +
      (mine === null ? '' : ' · your vote is highlighted') +
      status;
  }

  return {
    /** Call after the preview HTML has been replaced. */
    render() {
      pollElements().forEach((poll) => {
        build(poll);
        update(poll);
      });
    },
    /** Call when votes or the connection state may have changed. */
    refresh() {
      pollElements().forEach(update);
    },
  };
}
